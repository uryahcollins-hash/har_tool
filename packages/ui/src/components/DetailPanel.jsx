import { useState } from 'react';
import FindingsList from './FindingsList.jsx';

const s = {
  root: { width: 280, minWidth: 280, background: 'var(--bg2)', borderLeft: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  header: { padding: '10px 12px', borderBottom: '1px solid var(--border)' },
  url: { fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text2)', wordBreak: 'break-all', lineHeight: 1.5 },
  tabs: { display: 'flex', borderBottom: '1px solid var(--border)' },
  tab: (active) => ({ flex: 1, padding: '7px 0', textAlign: 'center', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: active ? 'var(--accent)' : 'var(--text3)', borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent', background: 'none', border: 'none' }),
  body: { flex: 1, overflowY: 'auto', padding: '10px 12px' },
  kv: { display: 'flex', gap: 8, padding: '3px 0', borderBottom: '1px solid rgba(48,54,61,.5)' },
  key: { fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)', minWidth: 90, flexShrink: 0, paddingTop: 1 },
  val: { fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text)', wordBreak: 'break-all', lineHeight: 1.5 },
  pre: { fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text)', lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
  dlCard: { background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px', marginBottom: 8 },
  dlEvent: { fontSize: 11, fontWeight: 600, color: 'var(--accent)', marginBottom: 6 },
  analyzeBtn: (loading) => ({ width: '100%', padding: '7px 0', background: loading ? 'var(--bg3)' : 'var(--accent)', color: loading ? 'var(--text2)' : '#000', border: 'none', borderRadius: 5, cursor: loading ? 'default' : 'pointer', fontWeight: 600, fontSize: 12, marginTop: 10 }),
};

function parseGa4Params(url) {
  try {
    return [...new URL(url).searchParams.entries()];
  } catch { return []; }
}

function Ga4Tab({ entry }) {
  const params = parseGa4Params(entry.url ?? '');
  if (params.length === 0) return <div style={{ color: 'var(--text3)', fontSize: 11 }}>No GA4 parameters found</div>;
  return (
    <div>
      {params.map(([k, v]) => (
        <div key={k} style={s.kv}>
          <span style={s.key}>{k}</span>
          <span style={s.val}>{v}</span>
        </div>
      ))}
    </div>
  );
}

function DataLayerTab({ entry, dataLayer }) {
  const eventName = (() => { try { return new URL(entry.url).searchParams.get('en'); } catch { return null; } })();
  const matches = dataLayer.filter(dl => dl.event === eventName);

  if (!eventName) return <div style={{ color: 'var(--text3)', fontSize: 11 }}>Not a GA4 hit — no event name to match</div>;
  if (matches.length === 0) return <div style={{ color: 'var(--text3)', fontSize: 11 }}>No dataLayer push found for "{eventName}"</div>;

  return (
    <div>
      {matches.map((dl, i) => (
        <div key={i} style={s.dlCard}>
          <div style={s.dlEvent}>{dl.event}</div>
          {Object.entries(dl).filter(([k]) => k !== 'event' && k !== 'sessionId' && k !== 'ts').map(([k, v]) => (
            <div key={k} style={s.kv}>
              <span style={s.key}>{k}</span>
              <span style={s.val}>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const CAT_COLOR = { consent: '#d29922', analytics: '#58a6ff', ads: '#3fb950', itp: '#f0883e', waf: '#f85149' };

const KNOWN_COOKIES = {
  _ga:                   { label: 'GA4 Client ID',           cat: 'analytics' },
  _gid:                  { label: 'GA4 Session (24h)',        cat: 'analytics' },
  _gcl_au:               { label: 'Google Ads GCL',          cat: 'ads' },
  _gcl_aw:               { label: 'GCLID click',             cat: 'ads' },
  _gcl_dc:               { label: 'Display click',           cat: 'ads' },
  FPID:                  { label: 'First-Party ID (ITP)',     cat: 'itp' },
  FPLC:                  { label: 'First-Party linker (ITP)', cat: 'itp' },
  CookieConsent:         { label: 'Cookiebot',               cat: 'consent' },
  OptanonConsent:        { label: 'OneTrust',                cat: 'consent' },
  OptanonAlertBoxClosed: { label: 'OneTrust banner',         cat: 'consent' },
  euconsent_v2:          { label: 'IAB TCF v2',              cat: 'consent' },
  euconsent:             { label: 'IAB TCF',                 cat: 'consent' },
  cmapi_cookie_privacy:  { label: 'TrustArc',                cat: 'consent' },
  uc_settings:           { label: 'Usercentrics',            cat: 'consent' },
  consentUUID:           { label: 'Quantcast consent',       cat: 'consent' },
  usprivacy:             { label: 'CCPA string',             cat: 'consent' },
  __cf_bm:               { label: 'Cloudflare Bot Mgmt',     cat: 'waf' },
  cf_clearance:          { label: 'Cloudflare challenge ⚠️', cat: 'waf' },
  __cflb:                { label: 'Cloudflare LB',           cat: 'waf' },
  datadome:              { label: 'DataDome',                cat: 'waf' },
  _dd_s:                 { label: 'DataDome session',        cat: 'waf' },
  _px2:                  { label: 'PerimeterX token',        cat: 'waf' },
  _px3:                  { label: 'PerimeterX human',        cat: 'waf' },
  ak_bmsc:               { label: 'Akamai Bot Mgmt',         cat: 'waf' },
  reese84:               { label: 'Kasada',                  cat: 'waf' },
  _fbp:                  { label: 'Facebook Pixel',          cat: 'ads' },
  _fbc:                  { label: 'Facebook click',          cat: 'ads' },
  _ttp:                  { label: 'TikTok Pixel',            cat: 'ads' },
  _uetsid:               { label: 'Bing UET session',        cat: 'ads' },
  _uetvid:               { label: 'Bing UET visitor',        cat: 'ads' },
};

function CookiesTab({ entry }) {
  const requestCookies = entry.cookies ?? [];
  const setCookies     = entry.setCookies ?? [];

  if (requestCookies.length === 0 && setCookies.length === 0) {
    return <div style={{ color: 'var(--text3)', fontSize: 11 }}>No cookies on this request</div>;
  }

  return (
    <div>
      {requestCookies.length > 0 && (
        <>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
            Request cookies ({requestCookies.length})
          </div>
          {requestCookies.map(({ name, value }) => {
            const known = KNOWN_COOKIES[name] ?? Object.entries(KNOWN_COOKIES).find(([k]) => name.startsWith(k))?.[1];
            const color = known ? (CAT_COLOR[known.cat] ?? 'var(--text2)') : 'var(--text2)';
            return (
              <div key={name} style={{ padding: '4px 0', borderBottom: '1px solid rgba(48,54,61,.5)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 10, color, fontWeight: 600 }}>{name}</span>
                  {known && <span style={{ fontSize: 9, padding: '1px 5px', background: 'rgba(255,255,255,.06)', borderRadius: 3, color }}>{known.label}</span>}
                  {known?.cat === 'waf' && <span style={{ fontSize: 9, color: 'var(--red)' }}>⚠ may block analytics</span>}
                  {known?.cat === 'itp' && <span style={{ fontSize: 9, color: 'var(--green)' }}>✓ ITP mitigation</span>}
                </div>
                <div style={{ fontFamily: 'var(--mono)', fontSize: 9, color: 'var(--text3)', wordBreak: 'break-all', lineHeight: 1.5 }}>{value || '(empty)'}</div>
              </div>
            );
          })}
        </>
      )}
      {setCookies.length > 0 && (
        <>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.06em', margin: '10px 0 6px' }}>
            Set-Cookie ({setCookies.length})
          </div>
          {setCookies.map((raw, i) => (
            <div key={i} style={{ fontFamily: 'var(--mono)', fontSize: 9, color: 'var(--text2)', padding: '3px 0', borderBottom: '1px solid rgba(48,54,61,.5)', wordBreak: 'break-all', lineHeight: 1.5 }}>{raw}</div>
          ))}
        </>
      )}
    </div>
  );
}

export default function DetailPanel({ entry, dataLayer, activeSession, onAskAI }) {
  const [tab, setTab] = useState('ga4');
  const [findings, setFindings] = useState(null);
  const [loading, setLoading] = useState(false);

  async function handleAnalyze() {
    if (!activeSession?.id || loading) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/analyze`, { method: 'POST' });
      const data = await res.json();
      setFindings(data.findings ?? []);
    } catch (err) {
      setFindings([{ severity: 'error', check: 'Request failed', detail: err.message, fix: 'Check that the server is running' }]);
    } finally {
      setLoading(false);
    }
  }

  if (!entry) return null;

  const eventName = (() => { try { return new URL(entry.url).searchParams.get('en'); } catch { return null; } })();

  return (
    <div style={s.root}>
      <div style={s.header}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text2)' }}>
            {entry.method ?? 'GET'} · <span style={{ color: entry.status >= 400 ? 'var(--red)' : 'var(--green)' }}>{entry.status ?? '—'}</span>
            {entry.duration != null && <span style={{ color: 'var(--text3)' }}> · {Math.round(entry.duration)}ms</span>}
          </div>
          {onAskAI && (
            <button
              onClick={() => onAskAI([entry])}
              title="Ask AI about this event"
              style={{ fontSize: 10, padding: '2px 7px', background: 'rgba(88,166,255,.12)', color: 'var(--accent)', border: '1px solid rgba(88,166,255,.3)', borderRadius: 4, cursor: 'pointer', fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap' }}
            >
              💬 Ask AI
            </button>
          )}
        </div>
        <div style={s.url}>{entry.url}</div>
      </div>

      <div style={s.tabs}>
        {[['ga4', 'GA4'], ['dl', 'DL'], ['cookies', 'Cookies'], ['raw', 'Raw']].map(([id, label]) => {
          const hasCookies = id === 'cookies' && ((entry.cookies?.length ?? 0) + (entry.setCookies?.length ?? 0)) > 0;
          return (
            <button key={id} style={{ ...s.tab(tab === id), position: 'relative' }} onClick={() => setTab(id)}>
              {label}
              {hasCookies && tab !== 'cookies' && (
                <span style={{ position: 'absolute', top: 4, right: 2, width: 5, height: 5, borderRadius: '50%', background: 'var(--amber)' }} />
              )}
            </button>
          );
        })}
      </div>

      <div style={s.body}>
        {tab === 'ga4'     && <Ga4Tab entry={entry} />}
        {tab === 'dl'      && <DataLayerTab entry={entry} dataLayer={dataLayer} />}
        {tab === 'cookies' && <CookiesTab entry={entry} />}
        {tab === 'raw'     && <pre style={s.pre}>{JSON.stringify(entry, null, 2)}</pre>}

        {activeSession && (
          <>
            <button style={s.analyzeBtn(loading)} onClick={handleAnalyze} disabled={loading}>
              {loading ? 'Analyzing…' : 'Analyze session'}
            </button>
            {findings !== null && <div style={{ marginTop: 10 }}><FindingsList findings={findings} /></div>}
          </>
        )}
      </div>
    </div>
  );
}
