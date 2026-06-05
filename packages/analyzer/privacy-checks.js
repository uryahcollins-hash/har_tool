// ---------------------------------------------------------------------------
// Privacy & Network QA — deterministic checks that run without an LLM call.
// Returns findings[] in the same shape as analyzeSession.
// LLM deep-scan is layered on top via privacyScanPrompt.
// ---------------------------------------------------------------------------

const GA4 = /google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/;
const GTM = /googletagmanager\.com\/gtm\.js|googletagmanager\.com\/gtag/;

// Consent Mode v2 gcs param values
// Format: G1XX where first digit = analytics consent, second = ads consent
// 0 = denied, 1 = granted
const GCS_MAP = {
  'G100': { analytics: false, ads: false, label: 'Both denied' },
  'G101': { analytics: false, ads: true,  label: 'Analytics denied, Ads granted' },
  'G110': { analytics: true,  ads: false, label: 'Analytics granted, Ads denied' },
  'G111': { analytics: true,  ads: true,  label: 'Both granted' },
};

// Cookies that indicate specific privacy/consent/WAF platforms
export const PRIVACY_COOKIE_PATTERNS = {
  // Consent platforms
  CookieConsent:          { label: 'CookiBot consent',         category: 'consent' },
  OptanonConsent:         { label: 'OneTrust consent',         category: 'consent' },
  OptanonAlertBoxClosed:  { label: 'OneTrust banner closed',   category: 'consent' },
  euconsent:              { label: 'IAB TCF consent',          category: 'consent' },
  euconsent_v2:           { label: 'IAB TCF v2 consent',       category: 'consent' },
  cmapi_cookie_privacy:   { label: 'TrustArc consent',         category: 'consent' },
  _pcid:                  { label: 'Usercentrics consent',     category: 'consent' },
  uc_settings:            { label: 'Usercentrics settings',    category: 'consent' },
  consentUUID:            { label: 'Quantcast consent',        category: 'consent' },
  usprivacy:              { label: 'CCPA string',              category: 'consent' },
  gdpr_consent:           { label: 'Generic GDPR consent',     category: 'consent' },

  // Google / GA4
  _ga:                    { label: 'GA4 Client ID',            category: 'analytics' },
  _gid:                   { label: 'GA4 Session (24h)',        category: 'analytics' },
  _ga_:                   { label: 'GA4 Container state',      category: 'analytics', prefix: true },
  _gcl_au:                { label: 'Google Ads (GCL)',         category: 'ads' },
  _gcl_aw:                { label: 'Google Ads click (GCLID)', category: 'ads' },
  _gcl_dc:                { label: 'Google Display click',     category: 'ads' },
  FPID:                   { label: 'First-Party ID (ITP fix)', category: 'itp' },
  FPLC:                   { label: 'First-Party linker cookie',category: 'itp' },

  // Apple ITP / Server-side GTM indicators
  _gat:                   { label: 'GA rate limit (old)',      category: 'analytics' },
  _gat_UA:                { label: 'UA rate limit (old)',      category: 'analytics', prefix: true },

  // Cloudflare
  __cflb:                 { label: 'Cloudflare LB',           category: 'waf' },
  cf_clearance:           { label: 'Cloudflare challenge',    category: 'waf' },
  __cf_bm:                { label: 'Cloudflare Bot Mgmt',     category: 'waf' },
  __cfruid:               { label: 'Cloudflare session',      category: 'waf' },

  // Other WAF / Bot Management
  _dd_s:                  { label: 'DataDome session',        category: 'waf' },
  datadome:               { label: 'DataDome token',          category: 'waf' },
  _px2:                   { label: 'PerimeterX token',        category: 'waf' },
  _px3:                   { label: 'PerimeterX human',        category: 'waf' },
  _pxhd:                  { label: 'PerimeterX device',       category: 'waf' },
  ak_bmsc:                { label: 'Akamai Bot Mgmt',         category: 'waf' },
  bm_sv:                  { label: 'Akamai session',          category: 'waf' },
  incap_ses:              { label: 'Imperva session',         category: 'waf', prefix: true },
  visid_incap:            { label: 'Imperva visitor',         category: 'waf', prefix: true },
  reese84:                { label: 'Kasada bot token',        category: 'waf' },

  // Attribution / Meta / Others
  _fbp:                   { label: 'Facebook Pixel',          category: 'ads' },
  _fbc:                   { label: 'Facebook click',          category: 'ads' },
  _ttp:                   { label: 'TikTok Pixel',            category: 'ads' },
  _uetsid:                { label: 'Bing UET session',        category: 'ads' },
  _uetvid:                { label: 'Bing UET visitor',        category: 'ads' },
  _pin_unauth:            { label: 'Pinterest unauth',        category: 'ads' },
};

function getParam(url, key) {
  try { return new URL(url).searchParams.get(key); } catch { return null; }
}

function getAllParams(url) {
  try { return Object.fromEntries(new URL(url).searchParams); } catch { return {}; }
}

function ts(entry) {
  return entry.ts ?? (entry.startedDateTime ? new Date(entry.startedDateTime).getTime() : 0);
}

// ---------------------------------------------------------------------------
// Deterministic checks
// ---------------------------------------------------------------------------

export function runPrivacyChecks(session) {
  const { entries = [], dataLayer = [], steps = [] } = session;
  const findings = [];
  const f = (severity, check, detail, fix, category = 'general') =>
    findings.push({ severity, check, detail, fix, category });

  const ga4Hits   = entries.filter(e => GA4.test(e.url ?? ''));
  const gtmHits   = entries.filter(e => GTM.test(e.url ?? ''));
  const allCookies = entries.flatMap(e => e.cookies ?? []);
  const cookieMap  = Object.fromEntries(allCookies.map(c => [c.name, c.value]));
  const setCookies = entries.flatMap(e => e.setCookies ?? []);

  // ── Consent Mode v2 ──────────────────────────────────────────────────────

  const gcsValues = [...new Set(ga4Hits.map(e => getParam(e.url, 'gcs')).filter(Boolean))];

  if (ga4Hits.length > 0 && gcsValues.length === 0) {
    f('error', 'Consent Mode: gcs param missing',
      `${ga4Hits.length} GA4 hits have no gcs param — Consent Mode is not implemented.`,
      'Implement Google Consent Mode v2 via gtag("consent","default",{...}) before GTM loads.',
      'consent');
  }

  gcsValues.forEach(gcs => {
    const info = GCS_MAP[gcs];
    if (!info) {
      f('warn', `Consent Mode: unknown gcs value "${gcs}"`,
        `gcs="${gcs}" is not a recognised Consent Mode v2 value.`,
        'Valid values: G100 (both denied), G101, G110, G111 (both granted).', 'consent');
    }
  });

  // Check: GA4 hits fire while consent is denied (gcs=G100 or G101)
  const hitsWithDeniedAnalytics = ga4Hits.filter(e => {
    const gcs = getParam(e.url, 'gcs');
    return gcs === 'G100' || gcs === 'G101';
  });
  if (hitsWithDeniedAnalytics.length > 0) {
    const enValues = [...new Set(hitsWithDeniedAnalytics.map(e => getParam(e.url, 'en')).filter(Boolean))];
    f('warn', 'Consent Mode: GA4 pings under denied analytics consent',
      `${hitsWithDeniedAnalytics.length} GA4 hit(s) sent with analytics consent denied (gcs indicates G1X0). Events: ${enValues.join(', ')}. These are consent-mode modeled pings — expected only if modeling is enabled.`,
      'Verify this is intentional (consent modeling). If not, ensure analytics_storage=denied blocks all hits.', 'consent');
  }

  // Check: dma / dma_cps params for EU Digital Markets Act
  const hitsMissingDma = ga4Hits.filter(e => {
    const p = getAllParams(e.url);
    return p.gcs && !p.dma;
  });
  if (hitsMissingDma.length > 0 && hitsMissingDma.length === ga4Hits.length) {
    f('info', 'Consent Mode v2: dma param not present',
      'No GA4 hits include the dma (Digital Markets Act) param. Required for EU users on Google properties.',
      'Add {region: ["AT","BE","BG"...]} to your consent default call, or enable DMA signals in GTM Consent Overview.', 'consent');
  }

  // Check: gad_source for Google Ads attribution under consent
  const hitsWithGad = ga4Hits.filter(e => getParam(e.url, 'gad_source'));
  if (hitsWithGad.length === 0 && ga4Hits.length > 0) {
    f('info', 'Google Ads: gad_source not detected',
      'No GA4 hits carry gad_source — Google Ads attribution may not be linked or no paid traffic in this session.',
      'Expected only on sessions arriving from Google Ads. Not an error if this is organic traffic.', 'consent');
  }

  // ── Consent ordering ──────────────────────────────────────────────────────

  const consentDlPush = dataLayer.find(e =>
    e.event === 'consent' || (typeof e['gtm.consent'] !== 'undefined') ||
    (e.event === 'default' && e['analytics_storage'])
  );
  const firstGa4Hit = ga4Hits[0];
  const gtmLoad     = dataLayer.find(e => e.event === 'gtm.js');

  if (firstGa4Hit && !consentDlPush) {
    f('warn', 'Consent ordering: no consent default detected in dataLayer',
      'GA4 hits fired but no consent default push was detected in the dataLayer before them.',
      'Call gtag("consent","default",{analytics_storage:"denied",...}) before the GTM script loads.', 'consent');
  }

  if (firstGa4Hit && consentDlPush) {
    const consentTs = consentDlPush.ts ?? 0;
    const ga4Ts     = ts(firstGa4Hit);
    if (consentTs > ga4Ts && ga4Ts > 0) {
      f('error', 'Consent ordering: GA4 fired before consent default',
        `First GA4 hit at ${new Date(ga4Ts).toISOString()} preceded consent default at ${new Date(consentTs).toISOString()}.`,
        'Move gtag("consent","default",...) to fire synchronously before the GTM container script tag.', 'consent');
    }
  }

  // ── ITP / Browser Privacy ─────────────────────────────────────────────────

  const gaClientId = cookieMap['_ga'];
  if (gaClientId) {
    // _ga set via JS (not server) will be capped to 7 days by Safari ITP
    // Server-side set cookies won't have this issue — check Set-Cookie for _ga
    const gaSetByCookieHeader = setCookies.some(raw => raw.startsWith('_ga=') || raw.includes('; _ga='));
    if (!gaSetByCookieHeader) {
      f('warn', 'ITP: _ga cookie may be set via JavaScript',
        'The _ga cookie was not detected in any Set-Cookie response header, suggesting it is set via document.cookie (JavaScript). Safari ITP caps JS-set cookies to 7 days, breaking cross-session attribution.',
        'Implement server-side GTM or use the Google Analytics Measurement Protocol to set _ga as an HTTP cookie from your server (removes ITP cap).', 'itp');
    }
  }

  const hasFPID = cookieMap['FPID'] || cookieMap['FPLC'];
  if (!hasFPID && ga4Hits.length > 0) {
    f('info', 'ITP: No First-Party ID (FPID) detected',
      'FPID/FPLC cookies were not found. Without server-set first-party cookies, Safari ITP limits GA4 client ID persistence to 7 days.',
      'Deploy server-side GTM or set FPID cookie from your server (HttpOnly, SameSite=Lax, 2-year expiry) to maintain attribution under ITP.', 'itp');
  }

  // Check for sGTM indicators (server-side GTM extends cookie lifetimes)
  const sgtmDomain = entries.find(e => {
    try {
      const host = new URL(e.url).hostname;
      return (host.includes('collect') || host.includes('gtm') || host.includes('analytics')) &&
             !host.includes('google') && !host.includes('googletagmanager');
    } catch { return false; }
  });

  // ── WAF / Bot Management interference ────────────────────────────────────

  const wafCookies = Object.entries(cookieMap).filter(([name]) =>
    PRIVACY_COOKIE_PATTERNS[name]?.category === 'waf' ||
    Object.entries(PRIVACY_COOKIE_PATTERNS).some(([k, v]) => v.prefix && name.startsWith(k) && v.category === 'waf')
  );
  if (wafCookies.length > 0) {
    const names = wafCookies.map(([n]) => n).join(', ');
    f('info', `WAF/Bot protection active: ${names.split(',')[0].trim()}…`,
      `Detected WAF/Bot Management cookies: ${names}. These services can intermittently block analytics requests, causing data gaps especially on first page loads or during bot challenges.`,
      'Monitor for GA4 hit drops on pages with active bot challenges. Consider server-side tagging to send analytics from your server, bypassing client-side blocking.', 'waf');
  }

  // Cloudflare specifically — check if cf_clearance is present (challenge was solved)
  if (cookieMap['cf_clearance']) {
    f('info', 'Cloudflare challenge cookie present (cf_clearance)',
      'This session passed a Cloudflare challenge. Any analytics fired before the challenge was solved will be missing.',
      'For authenticated/Cloudflare-protected pages, use server-side tagging to ensure analytics are not dropped during bot challenges.', 'waf');
  }

  // ── Network blocking indicators ───────────────────────────────────────────

  // GA4 endpoint errors
  const ga4Errors = ga4Hits.filter(e => (e.status ?? 0) >= 400 || e.status === 0);
  if (ga4Errors.length > 0) {
    f('error', `${ga4Errors.length} GA4 hit(s) blocked or failed`,
      `${ga4Errors.length} GA4 requests returned status ${[...new Set(ga4Errors.map(e => e.status ?? 0))].join('/')}. Possible causes: ad blocker, CSP violation, network error, or rate limiting.`,
      'Check browser console for CSP errors. Consider server-side GA4 (Measurement Protocol) as a fallback for ad-blocked users.', 'network');
  }

  // GTM loaded but zero GA4 hits — likely blocked
  if (gtmHits.length > 0 && ga4Hits.length === 0) {
    f('error', 'GTM loaded but no GA4 hits — possible ad blocker or misconfiguration',
      'GTM container script loaded successfully but no GA4 collection requests were detected. This typically means GA4 tags are being blocked by an ad blocker, browser privacy settings, or a misconfigured trigger.',
      'Test in an incognito window without extensions to rule out ad blockers. Check GTM preview to confirm GA4 tag is firing.', 'network');
  }

  // ── SPA / History change integrity ────────────────────────────────────────

  const historyChanges = dataLayer.filter(e =>
    e.event === 'gtm.historyChange' || e.event === 'gtm.historyChange-v2'
  );
  const pageViews = ga4Hits.filter(e => getParam(e.url, 'en') === 'page_view');

  if (historyChanges.length > 0) {
    historyChanges.forEach((hc, i) => {
      const hcTs = hc.ts ?? 0;
      const followingPv = pageViews.find(pv => ts(pv) > hcTs && ts(pv) < hcTs + 3000);
      if (!followingPv) {
        f('error', `SPA: No page_view after history change #${i + 1}`,
          `A gtm.historyChange event fired at ${new Date(hcTs).toISOString()} but no page_view GA4 hit followed within 3 seconds.`,
          'Ensure your GTM History Change trigger fires the GA4 page_view tag. Check the "Fires On" setting — it should fire on "All History Changes" or the specific push state event.', 'spa');
      }
    });

    // Check page_view dl param matches expected URL after history change
    pageViews.forEach(pv => {
      const dl = getParam(pv.url, 'dl');
      const dt = getParam(pv.url, 'dt');
      if (!dl) {
        f('warn', 'SPA: page_view missing dl (document location) param',
          `A page_view hit is missing the dl param. Without it, GA4 cannot attribute the hit to the correct page URL.`,
          'Ensure your GTM GA4 configuration tag sends document.location.href as the page_location parameter.', 'spa');
      }
    });
  }

  // Check: same cid (client ID) across all GA4 hits — session continuity
  const cids = [...new Set(ga4Hits.map(e => getParam(e.url, 'cid')).filter(Boolean))];
  if (cids.length > 1) {
    f('error', 'SPA: Multiple GA4 client IDs in one session',
      `Found ${cids.length} different cid values: ${cids.join(', ')}. This breaks session stitching and inflates user counts.`,
      'Ensure the GA4 tag always reads the client ID from the same first-party cookie (_ga). Avoid generating new client IDs on route changes.', 'spa');
  }

  // ── Attribution integrity ─────────────────────────────────────────────────

  const firstHit = ga4Hits[0];
  if (firstHit) {
    const dr = getParam(firstHit.url, 'dr');  // document referrer
    const cn = getParam(firstHit.url, 'cn');  // campaign name
    const cs = getParam(firstHit.url, 'cs');  // campaign source

    if (!dr && !cn && !cs) {
      f('info', 'Attribution: No referrer or UTM params on first hit',
        'The first GA4 hit carries no document referrer (dr) or campaign params (cn/cs). This session will be attributed as Direct.',
        'Expected for direct/bookmark traffic. If this was a paid or referral session, check that UTM params are present in the URL and not being stripped.', 'attribution');
    }

    // Check _gl linker if multiple domains appear
    const domains = [...new Set(entries.map(e => { try { return new URL(e.url).hostname; } catch { return null; } }).filter(Boolean))];
    const uniqueRootDomains = [...new Set(domains.map(d => d.split('.').slice(-2).join('.')))];
    if (uniqueRootDomains.length > 1) {
      const glOnFirstHit = getParam(firstHit.url, '_gl');
      if (!glOnFirstHit) {
        f('warn', 'Cross-domain: _gl linker param missing on multi-domain session',
          `Session spans ${uniqueRootDomains.length} domains (${uniqueRootDomains.join(', ')}) but no _gl linker param detected on GA4 hits. Cross-domain attribution will break.`,
          'Enable cross-domain measurement in your GA4 configuration tag and add all domains to the "Domains to include" list.', 'attribution');
      }
    }
  }

  return findings;
}

// ---------------------------------------------------------------------------
// LLM deep-scan prompt — passed to chatSession/scanAnomalies
// ---------------------------------------------------------------------------

export const PRIVACY_SCAN_SYSTEM = `You are an expert analytics privacy and compliance engineer specialising in:
- Google Consent Mode v2 (gcs, gad, dma, dma_cps params and their correct sequencing)
- Apple ITP (Intelligent Tracking Prevention) — cookie lifetime impacts, FPID/FPLC, server-side GTM as mitigation
- Firefox Enhanced Tracking Protection and Brave Shields — which third-party scripts get blocked
- WAF and bot management platforms (Cloudflare, DataDome, PerimeterX, Akamai) — how they interfere with analytics
- Content Security Policy violations that silently block analytics
- Ad blocker impact on GA4 data quality
- SPA (Single Page Application) analytics — history change handling, virtual page view completeness, client ID continuity
- Cross-domain attribution — _gl linker, cross-domain measurement setup
- Third-party cookie deprecation and its impact on GA4, Google Ads, and Meta Pixel

When analysing session data:
1. Check consent signals FIRST — is the order correct? Are defaults set before any measurement fires?
2. Identify any WAF cookies that suggest analytics may be intermittently blocked
3. Look for ITP risk factors — JS-set _ga cookie, missing FPID
4. Verify SPA integrity — every history change should produce exactly one page_view
5. Check attribution chain — referrer, UTM, cross-domain linker
6. Flag any hits with status 0 or 4xx/5xx as potential blocking evidence

Be specific — reference actual cookie values, timestamps, param values from the session data.
Format response in markdown with clear sections. Severity: 🔴 Critical | 🟡 Warning | 🔵 Info`;

export const PRIVACY_SCAN_PROMPT = `Perform a comprehensive privacy, consent, and network integrity scan on this session.
Cover:
1. Consent Mode v2 — gcs values, ordering, DMA compliance, ad consent signals
2. ITP / browser privacy — cookie lifetimes, FPID presence, server-side tagging indicators
3. WAF/bot protection — any interference with analytics delivery
4. Network blocking — failed hits, possible ad blocker or CSP evidence
5. SPA integrity — history changes vs page_views, client ID continuity
6. Attribution — UTM persistence, cross-domain linker, referrer accuracy

Session data:
`;
