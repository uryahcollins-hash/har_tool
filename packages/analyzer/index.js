import 'dotenv/config';
import { record } from './token-tracker.js';

const GA4_PATTERN = /google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/;

function parseGa4Params(url) {
  try {
    const u = new URL(url);
    const p = Object.fromEntries(u.searchParams);
    const result = { en: p.en, tid: p.tid, cid: p.cid, gcs: p.gcs, _gl: p._gl };
    for (const [k, v] of Object.entries(p)) {
      if (k.startsWith('ep.') || k.startsWith('epn.')) result[k] = v;
    }
    return result;
  } catch { return {}; }
}

// ---------------------------------------------------------------------------
// Deduplication — collapse repeated identical events to {en, count, example}
// ---------------------------------------------------------------------------

function dedupeHits(hits) {
  const groups = new Map();
  for (const hit of hits) {
    // Group key: event name + measurement ID + consent state
    const key = `${hit.en ?? '?'}|${hit.tid ?? ''}|${hit.gcs ?? ''}`;
    if (!groups.has(key)) {
      groups.set(key, { ...hit, count: 1 });
    } else {
      groups.get(key).count++;
    }
  }
  // Only collapse groups with 3+ identical hits — keep singletons/pairs as-is
  return [...groups.values()].map(({ count, ...hit }) =>
    count >= 3 ? { ...hit, _count: count } : hit
  );
}

// ---------------------------------------------------------------------------
// Intent routing — only send the data slice relevant to the query
// ---------------------------------------------------------------------------

const INTENT_PATTERNS = [
  { keys: ['consent','gcs','dma','cookiebot','onetrust','tcf','gdpr','ccpa'], slice: 'consent' },
  { keys: ['itp','safari','_ga','fpid','fplc','cookie','storage'], slice: 'cookies' },
  { keys: ['spa','history','pushstate','route','virtual','page_view','navigation'], slice: 'navigation' },
  { keys: ['purchase','order','transaction','ecommerce','revenue','cart','checkout'], slice: 'ecommerce' },
  { keys: ['cloudflare','waf','bot','block','ad blocker','blocked'], slice: 'waf' },
  { keys: ['attribution','utm','source','medium','campaign','_gl','linker','gclid'], slice: 'attribution' },
];

function detectIntent(message) {
  const lower = message.toLowerCase();
  for (const p of INTENT_PATTERNS) {
    if (p.keys.some(k => lower.includes(k))) return p.slice;
  }
  return 'full';
}

function slicePayload(payload, intent) {
  if (intent === 'full') return payload;

  const slices = {
    consent:     { ...payload, ga4Hits: payload.ga4Hits.filter(h => h.gcs || h.dma), dataLayerPushes: payload.dataLayerPushes.filter(e => /consent|cookie/i.test(e.event ?? '')) },
    cookies:     { summary: payload.summary, ga4Hits: payload.ga4Hits.slice(0, 5) },
    navigation:  { summary: payload.summary, ga4Hits: payload.ga4Hits.filter(h => ['page_view','user_engagement'].includes(h.en)), dataLayerPushes: payload.dataLayerPushes.filter(e => /page_view|historyChange|virtualPage/i.test(e.event ?? '')) },
    ecommerce:   { summary: payload.summary, ga4Hits: payload.ga4Hits.filter(h => /purchase|add_to_cart|begin_checkout|view_item/.test(h.en ?? '')), dataLayerPushes: payload.dataLayerPushes.filter(e => e.ecommerce) },
    waf:         { summary: payload.summary, errorResponses: payload.errorResponses, slowRequests: payload.slowRequests },
    attribution: { summary: payload.summary, ga4Hits: payload.ga4Hits.filter(h => h._gl || h.gad_source || h['ep.page_referrer']).slice(0, 20) },
  };
  return slices[intent] ?? payload;
}

// Keys worth sending to the LLM — skip bulky/redundant GA4 URL params
const GA4_KEEP = new Set([
  'en','tid','cid','sid','_p','gcs','dma','dma_cps','gad_source','_gl',
  'ep.page_location','ep.page_title','ep.page_referrer',
  'ep.item_id','ep.item_name','ep.item_category',
  'epn.value','epn.price','epn.quantity','epn.transaction_id',
  'ep.currency','ep.transaction_id','ep.coupon',
  'ep.search_term','ep.method','ep.content_type',
]);

function buildPayload(session) {
  const { entries = [], dataLayer = [], steps = [] } = session;
  const ga4Hits        = entries.filter(e => GA4_PATTERN.test(e.url ?? ''));
  const errorResponses = entries.filter(e => e.status >= 400);
  const slowRequests   = entries.filter(e => (e.duration ?? 0) > 1000);

  return {
    summary: {
      totalRequests:    entries.length,
      ga4HitCount:      ga4Hits.length,
      errorCount:       errorResponses.length,
      slowRequestCount: slowRequests.length,
    },
    // Only keep analytically relevant params, then deduplicate repeated events
    ga4Hits: dedupeHits(ga4Hits.slice(0, 80).map(e => {
      const all = parseGa4Params(e.url ?? '');
      const params = Object.fromEntries(all.filter(([k]) => GA4_KEEP.has(k)));
      return { status: e.status, ms: e.duration ? Math.round(e.duration) : undefined, ...params };
    })),
    dataLayerPushes: dataLayer.slice(0, 60).map(ev => {
      const { sessionId: _s, ts: _t, ...rest } = ev;
      // Flatten ecommerce.items to first item only to avoid repetition
      if (rest.ecommerce?.items?.length > 1) rest.ecommerce = { ...rest.ecommerce, items: rest.ecommerce.items.slice(0, 1), itemCount: ev.ecommerce.items.length };
      return rest;
    }),
    errorResponses: errorResponses.slice(0, 20).map(e => ({ path: (() => { try { return new URL(e.url).pathname; } catch { return e.url; } })(), status: e.status })),
    slowRequests:   slowRequests.slice(0, 10).map(e => ({ path: (() => { try { return new URL(e.url).pathname; } catch { return e.url; } })(), ms: Math.round(e.duration) })),
    recordedSteps:  steps.slice(0, 30).map(s => ({ action: s.action, selector: s.selector?.slice(0, 80), url: s.url })),
  };
}

// ---------------------------------------------------------------------------
// System prompts
// ---------------------------------------------------------------------------

const ANALYZE_SYSTEM = `You are a GA4/GTM analytics QA expert. Analyze the session data and return ONLY a JSON array of findings. No other text.
Each finding: { severity: 'error'|'warn'|'info', check: string, detail: string, fix: string }
Run these checks:
- GA4 measurement ID consistency (same tid on all hits?)
- Duplicate events (same en + same params within 2s?)
- purchase event has transaction_id, value, currency
- page_view fires on each navigation
- dataLayer push exists before GA4 hit for each ecommerce event
- Any 4xx/5xx on GA4 or GTM endpoints
- Consent mode: gcs param present and valid (G100/G111)
- Missing required params per event type (add_to_cart needs item details, etc)
- Cross-domain linker _gl present on outbound hits if multiple domains detected
Return [] if no issues found.`;

const ANOMALY_SYSTEM = `You are a GA4/GTM analytics QA expert specializing in finding subtle bugs and anomalies.
Deeply analyze this session HAR data and proactively surface anything that looks wrong, unusual, or worth investigating.
Look beyond obvious errors — find timing issues, ordering problems, missing expected events, suspicious patterns, and implementation inconsistencies.
Format your response in clear markdown with sections. Be specific — reference actual event names, parameter values, and timestamps from the data.
Focus on actionable findings a developer could fix.`;

const CHAT_SYSTEM = `You are an expert GA4/GTM analytics QA assistant with full access to the current session data.
You can answer questions about specific events, parameters, timing, tag behavior, dataLayer structure, and implementation quality.
Be concise and specific — reference actual values from the session data when answering.
When you spot issues while answering, mention them proactively.
Format responses in markdown. For code or parameter values use backtick formatting.`;

// ---------------------------------------------------------------------------
// Provider helpers — streaming and non-streaming
// ---------------------------------------------------------------------------

function getProvider() {
  return (process.env.ANALYZER_PROVIDER || 'anthropic').toLowerCase();
}

async function streamAnthropic({ system, messages, onChunk }) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  const stream = client.messages.stream({
    model:      process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
    max_tokens: 4096,
    system,
    messages,
  });
  for await (const chunk of stream) {
    if (chunk.type === 'content_block_delta' && chunk.delta?.type === 'text_delta') {
      onChunk(chunk.delta.text);
    }
  }
  const final = await stream.finalMessage();
  record({ prompt: final.usage?.input_tokens ?? 0, completion: final.usage?.output_tokens ?? 0, label: 'anthropic' });
  return final.content.find(b => b.type === 'text')?.text ?? '';
}

async function streamOpenAI({ system, messages, onChunk }) {
  const { default: OpenAI } = await import('openai');
  const client = new OpenAI();
  const stream = await client.chat.completions.create({
    model:  process.env.OPENAI_MODEL || 'gpt-4o',
    stream: true,
    messages: [{ role: 'system', content: system }, ...messages],
  });
  let full = '';
  let promptT = 0, completionT = 0;
  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta?.content ?? '';
    if (text) { onChunk(text); full += text; }
    if (chunk.usage) { promptT = chunk.usage.prompt_tokens ?? 0; completionT = chunk.usage.completion_tokens ?? 0; }
  }
  record({ prompt: promptT, completion: completionT, label: 'openai' });
  return full;
}

async function streamGemini({ system, messages, onChunk }) {
  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const client = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  const model  = client.getGenerativeModel({
    model: process.env.GEMINI_MODEL || 'gemini-1.5-pro',
    systemInstruction: system,
  });
  // Convert messages to Gemini format
  const history = messages.slice(0, -1).map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const lastMsg = messages[messages.length - 1].content;
  const chat = model.startChat({ history });
  const result = await chat.sendMessageStream(lastMsg);
  let full = '';
  for await (const chunk of result.stream) {
    const text = chunk.text();
    if (text) { onChunk(text); full += text; }
  }
  const meta = await result.response;
  const usage = meta.usageMetadata;
  record({ prompt: usage?.promptTokenCount ?? 0, completion: usage?.candidatesTokenCount ?? 0, label: 'gemini' });
  return full;
}

const STREAMERS = { anthropic: streamAnthropic, openai: streamOpenAI, gemini: streamGemini };

async function callStreaming({ system, messages, onChunk }) {
  const provider = getProvider();
  const fn = STREAMERS[provider];
  if (!fn) throw new Error(`Unknown ANALYZER_PROVIDER "${provider}"`);
  return fn({ system, messages, onChunk });
}

// Non-streaming for backward compat
async function callOnce(system, userContent) {
  let text = '';
  await callStreaming({
    system,
    messages: [{ role: 'user', content: userContent }],
    onChunk: t => { text += t; },
  });
  return text;
}

function parseFindings(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) throw new Error('Response is not an array');
  return parsed;
}

function errorFinding(msg) {
  return [{ severity: 'error', check: 'Analysis failed', detail: msg, fix: 'Check your API key env var is set' }];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function analyzeSession(session) {
  try {
    const payload = buildPayload(session);
    console.log(`[analyzer] provider=${getProvider()} ga4_hits=${payload.summary.ga4HitCount}`);
    const text = await callOnce(ANALYZE_SYSTEM, `Analyze this GA4/GTM session:\n\n${JSON.stringify(payload, null, 2)}`);
    return parseFindings(text);
  } catch (err) {
    return errorFinding(err.message);
  }
}

export async function scanAnomalies(session) {
  const payload = buildPayload(session);
  const text = await callOnce(
    ANOMALY_SYSTEM,
    `Scan this session for anomalies and unusual patterns:\n\n${JSON.stringify(payload, null, 2)}`
  );
  return text;
}

export async function privacyScan(session) {
  const { runPrivacyChecks, PRIVACY_SCAN_SYSTEM, PRIVACY_SCAN_PROMPT } = await import('./privacy-checks.js');

  // Run deterministic checks first — fast, no LLM cost
  const deterministicFindings = runPrivacyChecks(session);

  // Then run LLM deep-scan on top
  const payload = buildPayload(session);
  const llmMarkdown = await callOnce(
    PRIVACY_SCAN_SYSTEM,
    `${PRIVACY_SCAN_PROMPT}\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``
  );

  return { findings: deterministicFindings, markdown: llmMarkdown };
}

// Max history exchanges to keep — older turns are dropped to save tokens
const MAX_HISTORY_PAIRS = 6;

export async function chatSession({ session, message, history = [], onChunk }) {
  const intent  = detectIntent(message);
  const payload = slicePayload(buildPayload(session), intent);
  const contextBlock = `## Session Context${intent !== 'full' ? ` (${intent} slice)` : ''}\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\n\nAnswer the user's question about this session.`;

  // Keep only the most recent N pairs to bound history cost
  const trimmedHistory = history.slice(-(MAX_HISTORY_PAIRS * 2));

  const messages = trimmedHistory.length === 0
    ? [{ role: 'user', content: `${contextBlock}\n\n---\n\n${message}` }]
    : [
        { role: 'user', content: `${contextBlock}\n\n---\n\n${trimmedHistory[0].content}` },
        ...trimmedHistory.slice(1),
        { role: 'user', content: message },
      ];

  return callStreaming({ system: CHAT_SYSTEM, messages, onChunk });
}
