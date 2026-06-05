#!/usr/bin/env node
import { spawn } from 'child_process';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GA4 = /google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/;

// ---------------------------------------------------------------------------
// Arg parsing helpers
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { flags[key] = next; i++; }
      else flags[key] = true;
    } else {
      positional.push(argv[i]);
    }
  }
  return { flags, positional };
}

function required(flags, name) {
  if (!flags[name]) { console.error(`Missing required flag: --${name}`); process.exit(1); }
  return flags[name];
}

// ---------------------------------------------------------------------------
// Subcommands
// ---------------------------------------------------------------------------

function cmdServe() {
  console.log('Starting HAR QA server…\n');
  const child = spawn('node', [resolve(__dirname, 'packages/server/index.js')], {
    stdio: 'inherit',
    env: { ...process.env },
  });
  console.log('  Dashboard : http://localhost:3000');
  console.log('  WebSocket : ws://localhost:3001\n');
  child.on('exit', code => process.exit(code ?? 0));
}

function cmdCapture(flags) {
  const url     = required(flags, 'url');
  const session = required(flags, 'session');

  const env = { ...process.env };
  if (flags['gtm-auth'])    env.GTM_AUTH    = flags['gtm-auth'];
  if (flags['gtm-preview']) env.GTM_PREVIEW = flags['gtm-preview'];

  console.log(`\nStarting capture → session: ${session}`);
  console.log(`  URL     : ${url}`);
  if (env.GTM_AUTH) console.log('  GTM preview mode enabled');
  console.log('\n  Open the dashboard to see the live feed:');
  console.log('  → http://localhost:3000\n');

  const args = [
    resolve(__dirname, 'packages/collector/capture.js'),
    '--url', url,
    '--session', session,
  ];
  if (flags['gtm-auth'])    args.push('--gtm-auth',    flags['gtm-auth']);
  if (flags['gtm-preview']) args.push('--gtm-preview', flags['gtm-preview']);

  const child = spawn('node', args, { stdio: 'inherit', env }
  );
  child.on('exit', code => process.exit(code ?? 0));
}

async function cmdAnalyze(flags) {
  const session = required(flags, 'session');
  const harPath = resolve(process.cwd(), 'output', `${session}.har`);

  if (!existsSync(harPath)) {
    console.error(`HAR file not found: ${harPath}`);
    process.exit(1);
  }

  let har;
  try {
    har = JSON.parse(readFileSync(harPath, 'utf8'));
  } catch (e) {
    console.error(`Failed to parse HAR: ${e.message}`);
    process.exit(1);
  }

  const entries = (har.log?.entries ?? []).map(e => ({
    url:              e.request?.url ?? '',
    method:           e.request?.method ?? 'GET',
    status:           e.response?.status ?? 0,
    statusText:       e.response?.statusText ?? '',
    duration:         e.time ?? -1,
    startedDateTime:  e.startedDateTime,
  }));

  const sessionObj = { id: session, entries, dataLayer: [] };

  console.log(`\nAnalyzing session "${session}" — ${entries.length} entries, ${entries.filter(e => GA4.test(e.url)).length} GA4 hits…\n`);

  const { analyzeSession } = await import('./packages/analyzer/index.js');
  const findings = await analyzeSession(sessionObj);

  if (findings.length === 0) {
    console.log('  ✓  No issues found.\n');
    process.exit(0);
  }

  // Print findings as a formatted table
  const COL = { severity: 8, check: 32, detail: 50, fix: 40 };
  const pad = (s, n) => String(s ?? '').slice(0, n).padEnd(n);
  const SEV_COLOR = { error: '\x1b[31m', warn: '\x1b[33m', info: '\x1b[34m' };
  const RESET = '\x1b[0m';
  const DIM   = '\x1b[2m';

  const header = `${pad('SEVERITY', COL.severity)}  ${pad('CHECK', COL.check)}  ${pad('DETAIL', COL.detail)}  ${pad('FIX', COL.fix)}`;
  console.log(DIM + header + RESET);
  console.log(DIM + '─'.repeat(header.length) + RESET);

  for (const f of findings) {
    const color = SEV_COLOR[f.severity] ?? '';
    const row = `${pad(f.severity, COL.severity)}  ${pad(f.check, COL.check)}  ${pad(f.detail, COL.detail)}  ${pad(f.fix, COL.fix)}`;
    console.log(color + row + RESET);
  }
  console.log();

  const hasErrors = findings.some(f => f.severity === 'error');
  if (hasErrors) {
    console.error(`\x1b[31m✗  ${findings.filter(f => f.severity === 'error').length} error(s) found.\x1b[0m\n`);
    process.exit(1);
  }
  process.exit(0);
}

function cmdCompare(flags) {
  const aName = required(flags, 'a');
  const bName = required(flags, 'b');

  function loadHar(nameOrPath) {
    const p = nameOrPath.endsWith('.har')
      ? resolve(process.cwd(), nameOrPath)
      : resolve(process.cwd(), 'output', `${nameOrPath}.har`);
    if (!existsSync(p)) { console.error(`HAR not found: ${p}`); process.exit(1); }
    return JSON.parse(readFileSync(p, 'utf8'));
  }

  const harA = loadHar(aName);
  const harB = loadHar(bName);

  function extractGa4Hits(har) {
    return (har.log?.entries ?? [])
      .filter(e => GA4.test(e.request?.url ?? ''))
      .map(e => {
        const params = Object.fromEntries(new URL(e.request.url).searchParams);
        return { url: e.request.url, params, en: params.en ?? '(unknown)' };
      });
  }

  const hitsA = extractGa4Hits(harA);
  const hitsB = extractGa4Hits(harB);

  const eventsA = new Map();
  const eventsB = new Map();
  hitsA.forEach(h => { eventsA.set(h.en, [...(eventsA.get(h.en) ?? []), h]); });
  hitsB.forEach(h => { eventsB.set(h.en, [...(eventsB.get(h.en) ?? []), h]); });

  const allEvents = new Set([...eventsA.keys(), ...eventsB.keys()]);

  const BOLD  = '\x1b[1m';
  const GREEN = '\x1b[32m';
  const RED   = '\x1b[31m';
  const AMBER = '\x1b[33m';
  const DIM   = '\x1b[2m';
  const RESET = '\x1b[0m';

  console.log(`\n${BOLD}HAR Compare${RESET}  ${aName}  vs  ${bName}\n`);
  console.log(`  GA4 hits: ${BOLD}${hitsA.length}${RESET} in A,  ${BOLD}${hitsB.length}${RESET} in B\n`);

  let diffs = 0;

  for (const event of allEvents) {
    const inA = eventsA.has(event);
    const inB = eventsB.has(event);

    if (inA && !inB) {
      console.log(`${RED}  − [only in A]  ${event}  (${eventsA.get(event).length}×)${RESET}`);
      diffs++;
      continue;
    }
    if (!inA && inB) {
      console.log(`${GREEN}  + [only in B]  ${event}  (${eventsB.get(event).length}×)${RESET}`);
      diffs++;
      continue;
    }

    // Event in both — compare params of first occurrence
    const paramsA = eventsA.get(event)[0].params;
    const paramsB = eventsB.get(event)[0].params;
    const allKeys = new Set([...Object.keys(paramsA), ...Object.keys(paramsB)]);
    const paramDiffs = [];

    for (const k of allKeys) {
      if (paramsA[k] !== paramsB[k]) {
        paramDiffs.push({ k, a: paramsA[k], b: paramsB[k] });
      }
    }

    if (paramDiffs.length === 0) {
      console.log(`${DIM}  ✓  ${event}${RESET}`);
    } else {
      console.log(`${AMBER}  ~  ${event}  (${paramDiffs.length} param diff${paramDiffs.length > 1 ? 's' : ''})${RESET}`);
      for (const { k, a, b } of paramDiffs) {
        console.log(`       ${DIM}${k}${RESET}`);
        console.log(`         A: ${RED}${a ?? '(missing)'}${RESET}`);
        console.log(`         B: ${GREEN}${b ?? '(missing)'}${RESET}`);
      }
      diffs++;
    }
  }

  console.log(`\n  ${diffs === 0 ? `${GREEN}✓ No differences found.` : `${AMBER}${diffs} difference(s) found.`}${RESET}\n`);
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

const [,, subcommand, ...rest] = process.argv;
const { flags } = parseArgs(rest);

switch (subcommand) {
  case 'serve':   cmdServe();             break;
  case 'capture': cmdCapture(flags);      break;
  case 'analyze': cmdAnalyze(flags);      break;
  case 'compare': cmdCompare(flags);      break;
  default:
    console.log(`
har-qa — GA4/GTM Analytics QA Tool

Usage:
  har-qa serve
  har-qa capture --url <url> --session <name> [--gtm-auth X] [--gtm-preview Y]
  har-qa analyze --session <name>
  har-qa compare --a <session-or-path> --b <session-or-path>
`);
    process.exit(subcommand ? 1 : 0);
}
