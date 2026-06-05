// ---------------------------------------------------------------------------
// buildTimeline — merges network entries + dataLayer events into pages
//
// A new page starts when any of these appear:
//   • GA4 hit with en=page_view
//   • dataLayer event=gtm.historyChange
//   • dataLayer event matching /^(virtual)?pageview$/i
//
// Within each page, events are split into:
//   navigation  — page_view GA4 hit + GTM lifecycle (gtm.js/dom/load/init)
//   interactions — everything else
// ---------------------------------------------------------------------------

const GA4_PATTERN = /google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/;
const GTM_LIFECYCLE = /^gtm\.(js|dom|load|init|init_consent)$/;
const PAGE_VIEW_DL  = /^(virtual)?page.?view$|^gtm\.historyChange$/i;

function getEnParam(url) {
  try { return new URL(url).searchParams.get('en') ?? ''; } catch { return ''; }
}

function getPageParam(url, key) {
  try { return new URL(url).searchParams.get(key) ?? ''; } catch { return ''; }
}

function isPageBoundary(item) {
  if (item.kind === 'network') {
    return GA4_PATTERN.test(item.url) && getEnParam(item.url) === 'page_view';
  }
  return PAGE_VIEW_DL.test(item.event ?? '');
}

function isNavEvent(item) {
  if (item.kind === 'network') {
    return GA4_PATTERN.test(item.url) && getEnParam(item.url) === 'page_view';
  }
  return GTM_LIFECYCLE.test(item.event ?? '');
}

export function buildTimeline(entries, dataLayer) {
  // Merge into a unified stream with a stable ts
  const stream = [
    ...entries.map(e => ({
      kind: 'network',
      ts: e.ts ?? (e.startedDateTime ? new Date(e.startedDateTime).getTime() : 0),
      ...e,
    })),
    ...dataLayer.map(d => ({
      kind: 'datalayer',
      ts: d.ts ?? 0,
      ...d,
    })),
  ].sort((a, b) => a.ts - b.ts);

  if (stream.length === 0) return [];

  // Split into pages at each boundary
  const pages = [];
  let current = null;

  for (const item of stream) {
    if (isPageBoundary(item) || current === null) {
      // Determine page label
      let label = 'Unknown page';
      let url   = '';
      if (item.kind === 'network') {
        url   = getPageParam(item.url, 'dl') || getPageParam(item.url, 'dp') || item.url;
        label = getPageParam(item.url, 'dt') || url;
      } else if (item.kind === 'datalayer') {
        url   = item.page_location ?? item.dl ?? '';
        label = (item.page_title ?? item.dt ?? url) || item.event;
      }

      // Don't create a new page for the very first non-boundary event
      if (current !== null || isPageBoundary(item)) {
        current = { label, url, ts: item.ts, navigation: [], interactions: [] };
        pages.push(current);
      } else {
        current = { label: 'Pre-navigation', url: '', ts: item.ts, navigation: [], interactions: [] };
        pages.push(current);
      }
    }

    if (isNavEvent(item)) {
      current.navigation.push(item);
    } else {
      current.interactions.push(item);
    }
  }

  return pages;
}
