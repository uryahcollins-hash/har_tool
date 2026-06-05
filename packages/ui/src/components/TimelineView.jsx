import { useState } from 'react';
import { buildTimeline } from '../utils/buildTimeline.js';

const GA4 = /google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/;
const GTM = /googletagmanager\.com/;

function getEnParam(url) {
  try { return new URL(url).searchParams.get('en') ?? ''; } catch { return ''; }
}

function badge(item) {
  if (item.kind === 'datalayer') return { label: 'DL', bg: '#1e2d1e', color: '#3fb950' };
  if (GA4.test(item.url))        return { label: 'GA4', bg: '#1a3a5c', color: '#58a6ff' };
  if (GTM.test(item.url))        return { label: 'GTM', bg: '#1a3a2c', color: '#3fb950' };
  return                                { label: 'NET', bg: '#1c2128', color: '#8b949e' };
}

function label(item) {
  if (item.kind === 'datalayer') return item.event ?? '(no event)';
  const en = getEnParam(item.url);
  return en || item.url?.split('?')[0].split('/').pop() || item.url;
}

function ts(item) {
  return new Date(item.ts).toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const s = {
  root: { flex: 1, overflowY: 'auto', padding: '10px 0' },
  empty: { padding: 32, textAlign: 'center', color: 'var(--text3)', fontSize: 12 },
  page: { marginBottom: 2 },
  pageHeader: (open) => ({
    display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px',
    background: open ? 'var(--bg3)' : 'var(--bg2)',
    borderLeft: '3px solid var(--accent)',
    cursor: 'pointer', userSelect: 'none',
  }),
  pageIcon: { fontSize: 11, color: 'var(--accent)', flexShrink: 0 },
  pageLabel: { fontSize: 12, fontWeight: 600, color: 'var(--text)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  pageUrl: { fontSize: 10, fontFamily: 'var(--mono)', color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 160 },
  pageMeta: { fontSize: 10, color: 'var(--text3)', flexShrink: 0 },
  section: { padding: '4px 0 4px 22px', borderLeft: '1px solid var(--border)', marginLeft: 12 },
  sectionLabel: { fontSize: 10, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text3)', padding: '4px 12px 2px' },
  eventRow: (selected) => ({
    display: 'flex', alignItems: 'center', gap: 7, padding: '4px 12px',
    cursor: 'pointer',
    background: selected ? 'rgba(88,166,255,.08)' : 'transparent',
    borderRadius: 3,
  }),
  badge: (b) => ({ background: b.bg, color: b.color, borderRadius: 3, padding: '1px 5px', fontSize: 10, fontWeight: 700, fontFamily: 'var(--mono)', flexShrink: 0 }),
  eventLabel: { fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--text)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  eventTs: { fontSize: 10, color: 'var(--text3)', flexShrink: 0 },
  statusDot: (status) => ({ width: 6, height: 6, borderRadius: '50%', flexShrink: 0, background: status >= 400 ? 'var(--red)' : status > 0 ? 'var(--green)' : 'var(--text3)' }),
};

function EventRow({ item, selected, onClick }) {
  const b = badge(item);
  return (
    <div style={s.eventRow(selected)} onClick={() => onClick(item)}>
      <span style={s.statusDot(item.status ?? 0)} />
      <span style={s.badge(b)}>{b.label}</span>
      <span style={s.eventLabel} title={item.kind === 'network' ? item.url : JSON.stringify(item)}>{label(item)}</span>
      <span style={s.eventTs}>{ts(item)}</span>
    </div>
  );
}

function PageSection({ page, pageIndex, selectedEntry, setSelectedEntry, defaultOpen }) {
  const total = page.navigation.length + page.interactions.length;
  const [isOpen, setIsOpen] = useState(defaultOpen ?? true);

  return (
    <div style={s.page}>
      <div style={s.pageHeader(isOpen)} onClick={() => setIsOpen(v => !v)}>
        <span style={s.pageIcon}>{isOpen ? '▾' : '▸'}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={s.pageLabel}>{page.label || 'Page ' + (pageIndex + 1)}</div>
          {page.url && <div style={s.pageUrl}>{page.url}</div>}
        </div>
        <span style={s.pageMeta}>{total} event{total !== 1 ? 's' : ''}</span>
      </div>

      {isOpen && (
        <>
          {page.navigation.length > 0 && (
            <div style={s.section}>
              <div style={s.sectionLabel}>Navigation</div>
              {page.navigation.map((item, i) => (
                <EventRow key={i} item={item} selected={selectedEntry === item} onClick={setSelectedEntry} />
              ))}
            </div>
          )}
          {page.interactions.length > 0 && (
            <div style={s.section}>
              <div style={s.sectionLabel}>Interactions · {page.interactions.length}</div>
              {page.interactions.map((item, i) => (
                <EventRow key={i} item={item} selected={selectedEntry === item} onClick={setSelectedEntry} />
              ))}
            </div>
          )}
          {page.navigation.length === 0 && page.interactions.length === 0 && (
            <div style={{ padding: '6px 24px', fontSize: 11, color: 'var(--text3)' }}>No events captured</div>
          )}
        </>
      )}
    </div>
  );
}

export default function TimelineView({ entries, dataLayer, selectedEntry, setSelectedEntry }) {
  const pages = buildTimeline(entries, dataLayer);

  if (pages.length === 0) {
    return <div style={s.empty}>No timeline data yet — start a capture to see page-by-page breakdown</div>;
  }

  return (
    <div style={s.root}>
      {pages.map((page, i) => (
        <PageSection
          key={i}
          page={page}
          pageIndex={i}
          selectedEntry={selectedEntry}
          setSelectedEntry={setSelectedEntry}
          defaultOpen={i === pages.length - 1}
        />
      ))}
    </div>
  );
}
