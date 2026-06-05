import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { onChange as onTokenChange, snapshot as tokenSnapshot } from '../analyzer/token-tracker.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_DIST = resolve(__dirname, '../ui/dist');

const COLLECTOR      = resolve(__dirname, '../collector/capture.js');
const SAVED_PATH     = resolve(__dirname, '../../saved-sessions.json');

// --- State ---
const sessions = new Map();     // sessionId → session object
const uiClients = new Set();    // connected UI WebSocket clients
const captures = new Map();     // sessionId → child process
let runAllInProgress = false;

// --- Saved sessions helpers ---
function readSaved() {
  try { return JSON.parse(readFileSync(SAVED_PATH, 'utf8')); } catch { return []; }
}
function writeSaved(list) {
  writeFileSync(SAVED_PATH, JSON.stringify(list, null, 2));
}

function makeSession(id) {
  return { id, status: 'active', startedAt: Date.now(), entries: [], dataLayer: [], steps: [] };
}

function sessionSummary(s) {
  return { id: s.id, status: s.status, startedAt: s.startedAt, entryCount: s.entries.length, dataLayerCount: s.dataLayer.length };
}

// --- Broadcast helpers ---
function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const client of uiClients) {
    if (client.readyState === WebSocket.OPEN) client.send(data);
  }
}

// Broadcast token usage whenever any LLM call completes
onTokenChange(snap => broadcast({ type: 'tokens:update', ...snap }));

// --- Express ---
const app = express();
app.use(cors());
app.use(express.json());

if (existsSync(UI_DIST)) {
  app.use(express.static(UI_DIST));
}

// GET /api/sessions
app.get('/api/sessions', (_req, res) => {
  res.json([...sessions.values()].map(sessionSummary));
});

app.get('/api/tokens', (_req, res) => res.json(tokenSnapshot()));

// POST /api/sessions/import — ingest a HAR file exported from Chrome DevTools
app.post('/api/sessions/import', express.json({ limit: '50mb' }), (req, res) => {
  const har = req.body;
  const harEntries = har?.log?.entries ?? [];
  if (!harEntries.length) return res.status(400).json({ error: 'No entries found in HAR file' });

  const harPages = har?.log?.pages ?? [];
  const page     = harPages[0];
  const rawId    = req.query.name || page?.title?.slice(0, 40).replace(/[^a-z0-9_-]/gi, '-') || 'har-import';
  const id       = `${rawId}-${Date.now().toString().slice(-6)}`;
  const session  = makeSession(id);
  session.status = 'complete';
  session.url    = harEntries[0]?.request?.url ?? '';

  const GA_RE = /google-analytics|googletagmanager|analytics\.google|facebook\.net|\/api\//;

  // --- Extract navigation steps from HAR pages ---
  // Build a map of pageref → first document URL for that page
  const pageUrlMap = new Map();
  for (const e of harEntries) {
    const ref  = e.pageref;
    const url  = e.request?.url ?? '';
    const type = e.response?.content?.mimeType ?? '';
    if (ref && !pageUrlMap.has(ref) && (type.includes('html') || e.response?.redirectURL)) {
      pageUrlMap.set(ref, url);
    }
  }

  // Fall back: use page title URL if Chrome stored it in _url field
  for (const p of harPages) {
    if (!pageUrlMap.has(p.id) && p._url) pageUrlMap.set(p.id, p._url);
  }

  // Build goto steps from pages in chronological order
  const gotoSteps = harPages.map(p => ({
    action: 'goto',
    url: pageUrlMap.get(p.id) ?? '',
    ts: new Date(p.startedDateTime).getTime(),
  })).filter(s => s.url);

  // Deduplicate consecutive identical URLs (back/forward navigation artifacts)
  session.steps = gotoSteps.filter((s, i) => i === 0 || s.url !== gotoSteps[i - 1].url);

  // --- Parse analytics network entries ---
  for (const e of harEntries) {
    const url     = e.request?.url ?? '';
    const method  = e.request?.method ?? 'GET';
    const status  = e.response?.status ?? 0;
    const duration = e.timings ? Object.values(e.timings).filter(v => v > 0).reduce((a, b) => a + b, 0) : 0;
    const startedDateTime = e.startedDateTime;

    if (!GA_RE.test(url)) continue;

    const cookieHeader = e.request?.headers?.find(h => h.name.toLowerCase() === 'cookie')?.value ?? '';
    const cookies = cookieHeader.split(';').map(p => {
      const idx = p.indexOf('=');
      return idx === -1 ? { name: p.trim(), value: '' } : { name: p.slice(0, idx).trim(), value: p.slice(idx + 1).trim() };
    }).filter(c => c.name);

    const setCookies = (e.response?.headers ?? [])
      .filter(h => h.name.toLowerCase() === 'set-cookie')
      .map(h => h.value);

    const params = {};
    try { Object.assign(params, Object.fromEntries(new URL(url).searchParams)); } catch {}
    const postText = e.request?.postData?.text ?? '';
    if (postText) { try { Object.assign(params, Object.fromEntries(new URLSearchParams(postText))); } catch {} }

    session.entries.push({ url, method, status, duration, startedDateTime, params, cookies, setCookies });

    if (params.en) {
      session.dataLayer.push({ event: params.en, tid: params.tid, cid: params.cid, gcs: params.gcs, ts: new Date(startedDateTime).getTime() });
    }
  }

  sessions.set(id, session);
  broadcast({ type: 'session:start', session: sessionSummary(session) });
  broadcast({ type: 'session:end', sessionId: id, summary: sessionSummary(session) });

  for (const entry of session.entries) {
    broadcast({ type: 'network:hit', sessionId: id, entry });
  }
  for (const step of session.steps) {
    broadcast({ type: 'recorder:step', sessionId: id, step });
  }

  console.log(`[import] "${id}" — ${session.entries.length} analytics hits, ${session.steps.length} nav steps from ${harEntries.length} total HAR entries`);
  res.json({ id, entryCount: session.entries.length, total: harEntries.length });
});

// GET /api/sessions/:id
app.get('/api/sessions/:id', (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json(session);
});

// GET /api/sessions/:id/export  — HAR 1.2
app.get('/api/sessions/:id/export', (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const har = {
    log: {
      version: '1.2',
      creator: { name: 'har-qa-tool', version: '1.0.0' },
      pages: [{
        startedDateTime: new Date(session.startedAt).toISOString(),
        id: session.id,
        title: session.id,
        pageTimings: {},
      }],
      entries: session.entries.map(e => ({
        pageref: session.id,
        startedDateTime: e.startedDateTime || new Date(session.startedAt).toISOString(),
        time: e.duration ?? -1,
        request: {
          method: e.method || 'GET',
          url: e.url,
          httpVersion: 'HTTP/1.1',
          headers: e.requestHeaders ? Object.entries(e.requestHeaders).map(([name, value]) => ({ name, value })) : [],
          queryString: [],
          cookies: [],
          headersSize: -1,
          bodySize: -1,
        },
        response: {
          status: e.status ?? 0,
          statusText: e.statusText ?? '',
          httpVersion: 'HTTP/1.1',
          headers: e.responseHeaders ? Object.entries(e.responseHeaders).map(([name, value]) => ({ name, value })) : [],
          cookies: [],
          content: { size: -1, mimeType: e.mimeType ?? 'application/octet-stream' },
          redirectURL: '',
          headersSize: -1,
          bodySize: -1,
        },
        cache: {},
        timings: { send: -1, wait: e.duration ?? -1, receive: -1 },
      })),
    },
  };

  res.setHeader('Content-Disposition', `attachment; filename="${session.id}.har"`);
  res.setHeader('Content-Type', 'application/json');
  res.json(har);
});

// POST /api/sessions/:id/analyze
app.post('/api/sessions/:id/analyze', async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  try {
    const { analyzeSession } = await import('../analyzer/index.js');
    const findings = await analyzeSession(session);
    res.json({ findings });
  } catch (err) {
    console.error('[analyze] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sessions/:id/chat  — streaming SSE
app.post('/api/sessions/:id/chat', async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const { message, history = [] } = req.body;
  if (!message) return res.status(400).json({ error: 'message is required' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  try {
    const { chatSession } = await import('../analyzer/index.js');
    await chatSession({
      session,
      message,
      history,
      onChunk: (text) => {
        res.write(`data: ${JSON.stringify({ text })}\n\n`);
      },
    });
    res.write('data: [DONE]\n\n');
  } catch (err) {
    console.error('[chat] Error:', err.message);
    res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
  } finally {
    res.end();
  }
});

// POST /api/sessions/:id/scan  — proactive anomaly scan, returns markdown
app.post('/api/sessions/:id/scan', async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  try {
    const { scanAnomalies } = await import('../analyzer/index.js');
    const markdown = await scanAnomalies(session);
    res.json({ markdown });
  } catch (err) {
    console.error('[scan] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sessions/:id/privacy-scan
app.post('/api/sessions/:id/privacy-scan', async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  try {
    const { privacyScan } = await import('../analyzer/index.js');
    const result = await privacyScan(session);
    res.json(result);
  } catch (err) {
    console.error('[privacy-scan] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sessions/:id/save-steps — persist recorded steps to saved-sessions.json
// Accepts steps in body (authoritative) — falls back to server-side session.steps
app.post('/api/sessions/:id/save-steps', (req, res) => {
  const { name, url, steps: bodySteps } = req.body;
  const session  = sessions.get(req.params.id);
  const saveName = (name || req.params.id).trim();
  const saveUrl  = url || session?.entries?.[0]?.url?.split('?')[0] || '';
  const steps    = bodySteps?.length ? bodySteps : session?.steps;

  if (!steps?.length) return res.status(400).json({ error: 'No steps to save' });

  const list     = readSaved();
  const existing = list.find(s => s.name === saveName);
  const entry    = { name: saveName, url: saveUrl, steps };
  if (existing) { Object.assign(existing, entry); } else { list.push(entry); }
  writeSaved(list);
  broadcast({ type: 'saved:updated', saved: list });
  res.json({ ok: true, name: saveName, stepCount: steps.length });
});

// DELETE /api/sessions/:id
app.delete('/api/sessions/:id', (req, res) => {
  if (!sessions.has(req.params.id)) return res.status(404).json({ error: 'Session not found' });
  sessions.delete(req.params.id);
  res.json({ ok: true });
});

// POST /api/capture/start
app.post('/api/capture/start', (req, res) => {
  const { url, session, gtmAuth, gtmPreview, username, password } = req.body;
  if (!url || !session) return res.status(400).json({ error: 'url and session are required' });
  if (captures.has(session)) return res.status(409).json({ error: 'Session already capturing' });

  const args = ['--url', url, '--session', session];
  if (gtmAuth)    args.push('--gtm-auth',    gtmAuth);
  if (gtmPreview) args.push('--gtm-preview', gtmPreview);
  if (username)   args.push('--username',    username);
  if (password)   args.push('--password',    password);

  const env = { ...process.env };
  const child = spawn('node', [COLLECTOR, ...args], { env, stdio: 'pipe' });
  captures.set(session, child);

  child.stdout.on('data', d => process.stdout.write(`[capture:${session}] ${d}`));
  child.stderr.on('data', d => process.stderr.write(`[capture:${session}] ${d}`));
  child.on('exit', () => {
    captures.delete(session);
    broadcast({ type: 'capture:stopped', sessionId: session });
  });

  broadcast({ type: 'capture:started', sessionId: session });
  res.json({ ok: true, session });
});

// --- Saved sessions ---

// GET /api/saved
app.get('/api/saved', (_req, res) => res.json(readSaved()));

// POST /api/saved
app.post('/api/saved', (req, res) => {
  const { name, url, gtmAuth, gtmPreview, username, password } = req.body;
  if (!name || !url) return res.status(400).json({ error: 'name and url are required' });
  const list = readSaved();
  if (list.find(s => s.name === name)) return res.status(409).json({ error: 'A saved session with that name already exists' });
  const entry = { name, url, ...(gtmAuth && { gtmAuth }), ...(gtmPreview && { gtmPreview }), ...(username && { username }), ...(password && { password }) };
  list.push(entry);
  writeSaved(list);
  broadcast({ type: 'saved:updated', saved: list });
  res.status(201).json(entry);
});

// DELETE /api/saved/:name
app.delete('/api/saved/:name', (req, res) => {
  const list = readSaved().filter(s => s.name !== req.params.name);
  writeSaved(list);
  broadcast({ type: 'saved:updated', saved: list });
  res.json({ ok: true });
});

// Default auto-close delay for saved session runs (configurable via env)
const SAVED_TIMEOUT = process.env.SAVED_TIMEOUT_MS ?? '10000';

function spawnCapture(entry, sessionId, logPrefix) {
  const args = ['--url', entry.url, '--session', sessionId];
  if (entry.steps?.length) {
    args.push('--replay', entry.name);
  } else {
    args.push('--timeout', SAVED_TIMEOUT);
  }
  if (entry.gtmAuth)    args.push('--gtm-auth',    entry.gtmAuth);
  if (entry.gtmPreview) args.push('--gtm-preview', entry.gtmPreview);
  if (entry.username)   args.push('--username',    entry.username);
  if (entry.password)   args.push('--password',    entry.password);
  const child = spawn('node', [COLLECTOR, ...args], { env: process.env, stdio: 'pipe' });
  child.stdout.on('data', d => process.stdout.write(`[${logPrefix}] ${d}`));
  child.stderr.on('data', d => process.stderr.write(`[${logPrefix}] ${d}`));
  return child;
}

// POST /api/saved/run-all — run every saved session sequentially
app.post('/api/saved/run-all', (req, res) => {
  if (runAllInProgress) return res.status(409).json({ error: 'Run all already in progress' });
  const list = readSaved();
  if (list.length === 0) return res.status(400).json({ error: 'No saved sessions' });

  runAllInProgress = true;
  broadcast({ type: 'runall:start', total: list.length });
  res.json({ ok: true, total: list.length });

  (async () => {
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const sessionId = `${entry.name}-${Date.now()}`;
      broadcast({ type: 'runall:progress', index: i, total: list.length, sessionId, name: entry.name });

      await new Promise(resolve => {
        const child = spawnCapture(entry, sessionId, `run-all:${entry.name}`);
        captures.set(sessionId, child);
        broadcast({ type: 'capture:started', sessionId });
        child.on('exit', () => { captures.delete(sessionId); resolve(); });
      });

      broadcast({ type: 'capture:stopped', sessionId });
    }
    runAllInProgress = false;
    broadcast({ type: 'runall:done', total: list.length });
  })();
});

// POST /api/saved/:name/run — run a single saved session automatically
app.post('/api/saved/:name/run', (req, res) => {
  const entry = readSaved().find(s => s.name === req.params.name);
  if (!entry) return res.status(404).json({ error: 'Saved session not found' });

  const sessionId = `${entry.name}-${Date.now()}`;
  const child = spawnCapture(entry, sessionId, `saved:${entry.name}`);
  captures.set(sessionId, child);
  child.on('exit', () => { captures.delete(sessionId); broadcast({ type: 'capture:stopped', sessionId }); });
  broadcast({ type: 'capture:started', sessionId });
  res.json({ ok: true, sessionId });
});

// POST /api/capture/stop/:sessionId
app.post('/api/capture/stop/:sessionId', (req, res) => {
  const child = captures.get(req.params.sessionId);
  if (!child) return res.status(404).json({ error: 'No active capture for this session' });
  child.kill('SIGINT');
  res.json({ ok: true });
});

// --- HTTP + WS servers ---
const httpServer = createServer(app);
const wss = new WebSocketServer({ port: 3001 });

wss.on('connection', (socket) => {
  let isCollector = false;

  socket.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      console.error('[ws] Unparseable message:', raw.toString().slice(0, 120));
      return;
    }

    const { type, sessionId, payload, ts } = msg;
    const timestamp = new Date(ts ?? Date.now()).toISOString();

    // First message determines client role
    if (type === 'collector:register') {
      isCollector = true;
      console.log(`[${timestamp}] collector registered`);
      return;
    }

    if (!isCollector) {
      // Not yet registered as collector → treat as UI client
      uiClients.add(socket);
      return;
    }

    console.log(`[${timestamp}] collector → type=${type} session=${sessionId}`);

    switch (type) {
      case 'session:start': {
        const session = makeSession(sessionId);
        if (payload) Object.assign(session, payload);
        sessions.set(sessionId, session);
        broadcast({ type: 'session:start', session: sessionSummary(session) });
        break;
      }

      case 'network:hit': {
        const session = sessions.get(sessionId);
        if (!session) break;
        session.entries.push(payload);
        broadcast({ type: 'network:hit', sessionId, entry: payload });
        break;
      }

      case 'network:status': {
        const session = sessions.get(sessionId);
        if (!session) break;
        const entry = session.entries.findLast(e => e.url === payload?.url);
        if (entry) Object.assign(entry, {
          status:          payload.status,
          statusText:      payload.statusText,
          duration:        payload.duration,
          responseHeaders: payload.responseHeaders,
          setCookies:      payload.setCookies,
        });
        broadcast({ type: 'network:status', sessionId, payload });
        break;
      }

      case 'datalayer:push': {
        const session = sessions.get(sessionId);
        if (!session) break;
        session.dataLayer.push(payload);
        broadcast({ type: 'datalayer:push', sessionId, event: payload });
        break;
      }

      // Also handle the names capture.js actually sends
      case 'har_request': {
        const session = sessions.get(sessionId) ?? (() => { const s = makeSession(sessionId); sessions.set(sessionId, s); return s; })();
        session.entries.push(payload);
        broadcast({ type: 'network:hit', sessionId, entry: payload });
        break;
      }

      case 'datalayer_event': {
        const session = sessions.get(sessionId) ?? (() => { const s = makeSession(sessionId); sessions.set(sessionId, s); return s; })();
        session.dataLayer.push(payload);
        broadcast({ type: 'datalayer:push', sessionId, event: payload });
        break;
      }

      case 'recorder:step': {
        const session = sessions.get(sessionId);
        if (!session) break;
        session.steps.push(payload);
        broadcast({ type: 'recorder:step', sessionId, step: payload });
        break;
      }

      case 'session:end': {
        const session = sessions.get(sessionId);
        if (!session) break;
        session.status = 'complete';
        session.endedAt = Date.now();
        broadcast({ type: 'session:end', sessionId, summary: sessionSummary(session) });
        // Auto-scan for anomalies in the background
        if (session.entries.length > 0) {
          import('../analyzer/index.js').then(({ scanAnomalies }) =>
            scanAnomalies(session).then(markdown => {
              session.anomalyScan = markdown;
              broadcast({ type: 'chat:proactive', sessionId, markdown });
            }).catch(err => console.error('[scan] auto-scan failed:', err.message))
          );
        }
        break;
      }

      default:
        console.warn(`[${timestamp}] unknown type: ${type}`);
    }
  });

  socket.on('close', () => {
    uiClients.delete(socket);
    if (isCollector) console.log(`[${new Date().toISOString()}] collector disconnected`);
  });

  socket.on('error', (err) => {
    console.error('[ws] socket error:', err.message);
    uiClients.delete(socket);
  });
});

httpServer.listen(3000, () => {
  console.log(`[server] HTTP  → http://localhost:3000`);
  console.log(`[server] WS ingest → ws://localhost:3001`);
  if (existsSync(UI_DIST)) console.log(`[server] Serving UI from ${UI_DIST}`);
});

httpServer.on('error', (err) => {
  console.error('[server] HTTP error:', err.message);
  process.exit(1);
});

wss.on('error', (err) => {
  console.error('[server] WS error:', err.message);
});
