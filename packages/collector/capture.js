#!/usr/bin/env node
import 'dotenv/config';
import { chromium } from 'playwright';
import WebSocket from 'ws';
import { mkdirSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Arg parsing
// ---------------------------------------------------------------------------

const flags = {};
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i].startsWith('--') && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) {
    flags[process.argv[i].slice(2)] = process.argv[++i];
  }
}

const {
  url:           targetUrl,
  session:       sessionName,
  'gtm-auth':    gtmAuth,
  'gtm-preview': gtmPreview,
  timeout:       timeoutFlag,
  replay:        replayName,
  username:      basicUser,
  password:      basicPass,
} = flags;
const timeoutMs = timeoutFlag ? parseInt(timeoutFlag, 10) : null;

if (!targetUrl || !sessionName) {
  console.error('Usage: node capture.js --url <url> --session <name> [--username U] [--password P] [--gtm-auth X] [--gtm-preview Y] [--timeout <ms>] [--replay <saved-name>]');
  process.exit(1);
}

const WS_URL     = process.env.WS_URL || 'ws://localhost:3001';
const OUTPUT_DIR = resolve(__dirname, '../../output');
const SAVED_PATH = resolve(__dirname, '../../saved-sessions.json');
const GA_PATTERN = /google-analytics|googletagmanager|analytics\.google|facebook\.net|\/api\//;

// Load replay steps from saved-sessions.json if --replay flag is set
function loadReplaySteps() {
  if (!replayName) return null;
  try {
    const saved = JSON.parse(readFileSync(SAVED_PATH, 'utf8'));
    const entry = saved.find(s => s.name === replayName);
    if (!entry?.steps?.length) { console.warn(`[replay] No steps found for "${replayName}"`); return null; }
    console.log(`[replay] Loaded ${entry.steps.length} steps from "${replayName}"`);
    return entry.steps;
  } catch (e) {
    console.error('[replay] Could not load saved steps:', e.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// WebSocket — connect first, emit session:start on open
// ---------------------------------------------------------------------------

const ws = new WebSocket(WS_URL);

function send(type, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, sessionId: sessionName, payload, ts: Date.now() }));
  }
}

ws.on('error', () => {});

const wsReady = new Promise(resolve => {
  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'collector:register' }));
    send('session:start', { url: targetUrl, replay: !!replayName });
    console.log(`[ws] session:start → ${sessionName}`);
    resolve();
  });
  setTimeout(resolve, 2000);
});

// ---------------------------------------------------------------------------
// Shutdown
// ---------------------------------------------------------------------------

let context;
let pollInterval;

async function shutdown() {
  console.log('\nShutting down…');
  clearInterval(pollInterval);
  if (context) {
    try { await context.close(); } catch { /* already closed */ }
  }
  send('session:end', {});
  console.log(`HAR written → output/${sessionName}.har`);
  setTimeout(() => process.exit(0), 300);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ---------------------------------------------------------------------------
// Replay executor
// ---------------------------------------------------------------------------

async function executeSteps(page, steps) {
  for (const step of steps) {
    console.log(`[replay] ${step.action}${step.selector ? ' ' + step.selector : step.url ? ' ' + step.url : ''}`);
    try {
      switch (step.action) {
        case 'goto':
          await page.goto(step.url, { waitUntil: 'networkidle', timeout: 30_000 });
          break;
        case 'click':
          await page.locator(step.selector).first().click({ timeout: 10_000 });
          await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
          break;
        case 'fill':
          await page.locator(step.selector).first().fill(step.value ?? '', { timeout: 10_000 });
          break;
        case 'scroll':
          await page.evaluate(y => window.scrollTo({ top: y, behavior: 'smooth' }), step.y ?? 0);
          await page.waitForTimeout(400);
          break;
        case 'wait':
          await page.waitForTimeout(step.ms ?? 1000);
          break;
      }
    } catch (err) {
      console.warn(`[replay] Step failed (${step.action}): ${err.message}`);
      send('recorder:step-error', { step, error: err.message });
    }
    // Small gap between steps to let tags fire
    await page.waitForTimeout(300);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

await wsReady;

mkdirSync(OUTPUT_DIR, { recursive: true });

const replaySteps = loadReplaySteps();

// Prefer real installed Chrome — much harder for Cloudflare to fingerprint
// Falls back to Playwright's bundled Chromium if Chrome is not installed
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  console.log('[browser] Using system Chrome');
} catch {
  console.warn('[browser] System Chrome not found — falling back to Playwright Chromium');
  browser = await chromium.launch({
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
  });
}
// Extract Basic Auth from URL (https://user:pass@host) or --username/--password flags
let authUser, authPass;
try {
  const parsed = new URL(targetUrl);
  authUser = basicUser || parsed.username || null;
  authPass = basicPass || parsed.password || '';
} catch { authUser = basicUser || null; authPass = basicPass || ''; }

if (authUser) console.log(`[auth] HTTP Basic Auth as "${authUser}"`);

context = await browser.newContext({
  recordHar: {
    path: resolve(OUTPUT_DIR, `${sessionName}.har`),
    urlFilter: GA_PATTERN,
  },
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  // Context-level credentials (works with Playwright Chromium)
  ...(authUser && { httpCredentials: { username: authUser, password: authPass } }),
});
const page = await context.newPage();

// Remove webdriver fingerprint — Cloudflare checks this
await context.addInitScript(() => {
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  delete navigator.__proto__.webdriver;
});

// Inject dataLayer patch + GTM preview params
await page.addInitScript(
  ({ auth, preview }) => {
    if (auth && preview) {
      const origPushState    = history.pushState.bind(history);
      const origReplaceState = history.replaceState.bind(history);
      function injectGtmParams(url) {
        try {
          const u = new URL(url, location.href);
          u.searchParams.set('gtm_auth', auth);
          u.searchParams.set('gtm_preview', preview);
          u.searchParams.set('gtm_cookies_win', 'x');
          return u.toString();
        } catch { return url; }
      }
      history.pushState    = (s, t, u) => origPushState(s, t, u ? injectGtmParams(u) : u);
      history.replaceState = (s, t, u) => origReplaceState(s, t, u ? injectGtmParams(u) : u);
    }
    window.__qaLayer = [];
    window.dataLayer = window.dataLayer || [];
    const _push = window.dataLayer.push.bind(window.dataLayer);
    window.dataLayer.push = function (...args) {
      for (const item of args) window.__qaLayer.push(item);
      return _push(...args);
    };
  },
  { auth: gtmAuth || null, preview: gtmPreview || null }
);

// Inject the step recorder (only in manual capture mode — not needed for replay)
if (!replaySteps) {
  await page.addInitScript({ path: resolve(__dirname, 'recorder-script.js') });
}

// Inject Authorization header on every request to the target origin.
// This is the reliable fallback for system Chrome where context.httpCredentials
// may not intercept the browser's native auth challenge dialog.
if (authUser) {
  const authHeader = `Basic ${Buffer.from(`${authUser}:${authPass}`).toString('base64')}`;
  const targetOrigin = (() => { try { return new URL(targetUrl).origin; } catch { return targetUrl; } })();
  await page.route(`${targetOrigin}/**`, async (route) => {
    await route.continue({ headers: { ...route.request().headers(), Authorization: authHeader } });
  });
  console.log(`[auth] Authorization header injected for ${targetOrigin}`);
}

// Parse cookie string into array of { name, value } objects
function parseCookieHeader(cookieStr) {
  if (!cookieStr) return [];
  return cookieStr.split(';').map(pair => {
    const idx = pair.indexOf('=');
    return idx === -1
      ? { name: pair.trim(), value: '' }
      : { name: pair.slice(0, idx).trim(), value: pair.slice(idx + 1).trim() };
  }).filter(c => c.name);
}

// Network listeners
page.on('request', (request) => {
  if (!GA_PATTERN.test(request.url())) return;
  let params = {};
  try { params = Object.fromEntries(new URL(request.url()).searchParams); } catch { /* ok */ }
  const post = request.postData();
  if (post) { try { Object.assign(params, Object.fromEntries(new URLSearchParams(post))); } catch { /* ok */ } }
  const headers  = request.headers();
  const cookies  = parseCookieHeader(headers['cookie'] ?? headers['Cookie']);
  send('network:hit', { url: request.url(), method: request.method(), status: 0, params, cookies, requestHeaders: headers, ts: Date.now() });
});

page.on('response', async (response) => {
  if (!GA_PATTERN.test(response.url())) return;
  const headers     = response.headers();
  const setCookies  = Object.entries(headers)
    .filter(([k]) => k.toLowerCase() === 'set-cookie')
    .map(([, v]) => v);
  send('network:status', { url: response.url(), status: response.status(), responseHeaders: headers, setCookies });
});

// Poll __qaLayer + __qaSteps every 500ms
pollInterval = setInterval(async () => {
  try {
    const [dlItems, steps] = await page.evaluate(() => {
      const dl = window.__qaLayer || [];
      const st = window.__qaSteps || [];
      window.__qaLayer = [];
      window.__qaSteps = [];
      return [dl, st];
    });
    for (const item of dlItems) send('datalayer:push', item);
    for (const step of steps)   send('recorder:step',  step);
  } catch { /* page navigating */ }
}, 500);

// Build initial URL — embed Basic Auth credentials directly so the browser
// handles the 401 challenge natively (most reliable approach for Cloudflare-protected sites)
const initialUrl = (() => {
  try {
    const u = new URL(targetUrl);
    // Embed credentials in URL if provided — browser sends them on first request
    if (authUser) {
      u.username = authUser;
      u.password = authPass ?? '';
    }
    if (gtmAuth && gtmPreview) {
      u.searchParams.set('gtm_auth', gtmAuth);
      u.searchParams.set('gtm_preview', gtmPreview);
      u.searchParams.set('gtm_cookies_win', 'x');
    }
    return u.toString();
  } catch { return targetUrl; }
})();

// Strip credentials from display URL to avoid leaking them in logs
const displayUrl = (() => { try { const u = new URL(initialUrl); u.username = ''; u.password = ''; return u.toString(); } catch { return initialUrl; } })();
console.log(`Navigating → ${displayUrl}`);
if (gtmAuth)     console.log('GTM preview mode active');
if (replaySteps) console.log(`Replaying ${replaySteps.length} saved steps…`);

try {
  await page.goto(initialUrl, { waitUntil: 'networkidle', timeout: 60_000 });
} catch (err) {
  if (err.message.includes('ERR_INVALID_AUTH_CREDENTIALS')) {
    console.error('[auth] HTTP Basic Auth required. Pass --username and --password flags.');
  } else if (err.message.includes('ERR_NAME_NOT_RESOLVED') || err.message.includes('ERR_CONNECTION_REFUSED')) {
    console.error(`[nav] Could not reach ${displayUrl} — check the URL and network.`);
  } else {
    console.error(`[nav] Navigation failed: ${err.message}`);
  }
  await shutdown();
}

if (replaySteps) {
  // Execute recorded steps then auto-close
  await executeSteps(page, replaySteps);
  console.log('[replay] All steps complete.');
  await shutdown();
} else if (timeoutMs) {
  console.log(`Page loaded. Auto-closing in ${timeoutMs}ms…`);
  await new Promise(r => setTimeout(r, timeoutMs));
  await shutdown();
} else {
  console.log('Page loaded. Interact with the browser — steps are being recorded.');
  console.log('Press Ctrl+C to end session and write HAR.');
  await new Promise(() => {});
}
