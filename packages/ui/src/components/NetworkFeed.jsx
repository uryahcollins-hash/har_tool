import { useState, useRef, useEffect } from 'react';
import TimelineView from './TimelineView.jsx';

const GA4 = /google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/;
const GTM = /googletagmanager\.com/;
const PIXEL = /facebook\.com\/tr|tiktok|snap\.com|pinterest/;
const API = /\/api\//;

function classifyEntry(entry) {
  const url = entry.url ?? '';
  if (GA4.test(url)) return 'GA4';
  if (GTM.test(url)) return 'GTM';
  if (PIXEL.test(url)) return 'Pixel';
  if (API.test(url)) return 'API';
  return 'Other';
}

function getEventName(entry) {
  try {
    return new URL(entry.url).searchParams.get('en') ?? '';
  } catch { return ''; }
}

function formatTime(entry) {
  if (!entry.startedDateTime) return '--';
  return new Date(entry.startedDateTime).toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const BADGE_COLORS = {
  GA4:   { bg: '#1a3a5c', color: '#58a6ff' },
  GTM:   { bg: '#1a3a2c', color: '#3fb950' },
  Pixel: { bg: '#3a2c1a', color: '#d29922' },
  API:   { bg: '#2a1a3a', color: '#bc8cff' },
  Other: { bg: '#1c2128', color: '#8b949e' },
};

const CHIPS = ['All', 'GA4', 'GTM', 'Pixel', 'API', 'Errors', 'Slow'];

const s = {
  root: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--bg)' },
  toolbar: { padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', background: 'var(--bg2)' },
  viewToggle: { display: 'flex', border: '1px solid var(--border)', borderRadius: 5, overflow: 'hidden', flexShrink: 0 },
  viewBtn: (active) => ({ padding: '3px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer', border: 'none', background: active ? 'var(--accent)' : 'transparent', color: active ? '#000' : 'var(--text3)' }),
  search: { flex: 1, minWidth: 140, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 4, padding: '4px 8px', color: 'var(--text)', fontSize: 12, outline: 'none' },
  chip: (active) => ({ padding: '2px 9px', borderRadius: 10, fontSize: 11, fontWeight: 600, cursor: 'pointer', border: active ? '1px solid var(--accent)' : '1px solid var(--border)', background: active ? 'rgba(88,166,255,.12)' : 'transparent', color: active ? 'var(--accent)' : 'var(--text2)' }),
  stats: { padding: '5px 12px', display: 'flex', gap: 16, borderBottom: '1px solid var(--border)', background: 'var(--bg2)' },
  stat: { fontSize: 11, color: 'var(--text2)' },
  statVal: { color: 'var(--text)', fontWeight: 600, fontFamily: 'var(--mono)' },
  table: { flex: 1, overflowY: 'auto' },
  row: (selected) => ({ display: 'grid', gridTemplateColumns: '68px 52px 1fr 48px 52px 20px', gap: 8, padding: '5px 12px', alignItems: 'center', cursor: 'pointer', background: selected ? 'var(--bg3)' : 'transparent', borderBottom: '1px solid var(--border)', ':hover': {} }),
  cell: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  badge: (type) => ({ ...BADGE_COLORS[type], borderRadius: 3, padding: '1px 5px', fontSize: 10, fontWeight: 700, fontFamily: 'var(--mono)', display: 'inline-block' }),
  urlCell: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--mono)', fontSize: 11 },
  status: (code) => ({ fontFamily: 'var(--mono)', fontSize: 11, color: code >= 400 ? 'var(--red)' : code >= 300 ? 'var(--amber)' : 'var(--green)' }),
  ms: { fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text2)' },
  empty: { padding: 32, textAlign: 'center', color: 'var(--text3)', fontSize: 12 },
};

export default function NetworkFeed({ entries, dataLayer, selectedEntry, setSelectedEntry, onAskAI }) {
  const [view, setView] = useState('list');   // 'list' | 'timeline'
  const [search, setSearch] = useState('');
  const [chip, setChip] = useState('All');
  const [checkedIdxs, setCheckedIdxs] = useState(new Set());
  const tableRef = useRef(null);
  const prevLengthRef = useRef(0);

  // Auto-scroll to top when new entries arrive and list is already at top
  useEffect(() => {
    if (entries.length > prevLengthRef.current) {
      const el = tableRef.current;
      if (el && el.scrollTop < 60) el.scrollTop = 0;
    }
    prevLengthRef.current = entries.length;
  }, [entries.length]);

  const filtered = entries.filter(entry => {
    const type = classifyEntry(entry);
    const url = entry.url ?? '';
    const matchSearch = !search || url.toLowerCase().includes(search.toLowerCase());
    let matchChip = true;
    if (chip === 'GA4')    matchChip = type === 'GA4';
    else if (chip === 'GTM')    matchChip = type === 'GTM';
    else if (chip === 'Pixel')  matchChip = type === 'Pixel';
    else if (chip === 'API')    matchChip = type === 'API';
    else if (chip === 'Errors') matchChip = (entry.status ?? 0) >= 400;
    else if (chip === 'Slow')   matchChip = (entry.duration ?? 0) > 1000;
    return matchSearch && matchChip;
  });

  const ga4Count  = entries.filter(e => GA4.test(e.url ?? '')).length;
  const errCount  = entries.filter(e => (e.status ?? 0) >= 400).length;
  const slowCount = entries.filter(e => (e.duration ?? 0) > 1000).length;

  return (
    <div style={s.root}>
      <div style={s.toolbar}>
        <div style={s.viewToggle}>
          <button style={s.viewBtn(view === 'list')}     onClick={() => setView('list')}>List</button>
          <button style={s.viewBtn(view === 'timeline')} onClick={() => setView('timeline')}>Timeline</button>
        </div>
        {view === 'list' && (
          <>
            <input style={s.search} placeholder="Filter URLs…" value={search} onChange={e => setSearch(e.target.value)} />
            {CHIPS.map(c => (
              <button key={c} style={s.chip(chip === c)} onClick={() => setChip(c)}>{c}</button>
            ))}
          </>
        )}
      </div>

      {checkedIdxs.size > 0 && (
        <div style={{ padding: '5px 12px', background: 'rgba(88,166,255,.08)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11, color: 'var(--accent)' }}>{checkedIdxs.size} selected</span>
          <button
            style={{ fontSize: 11, padding: '2px 10px', background: 'var(--accent)', color: '#000', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}
            onClick={() => {
              const selected = filtered.filter((_, i) => checkedIdxs.has(i));
              onAskAI?.(selected);
              setCheckedIdxs(new Set());
            }}
          >💬 Ask AI</button>
          <button style={{ fontSize: 11, color: 'var(--text3)', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setCheckedIdxs(new Set())}>Clear</button>
        </div>
      )}

      <div style={s.stats}>
        {[['Total', entries.length], ['GA4', ga4Count], ['Errors', errCount, errCount > 0 && 'var(--red)'], ['Slow', slowCount, slowCount > 0 && 'var(--amber)']].map(([label, val, color]) => (
          <span key={label} style={s.stat}>
            {label}: <span style={{ ...s.statVal, color: color || 'var(--text)' }}>{val}</span>
          </span>
        ))}
      </div>

      {view === 'timeline' && (
        <TimelineView
          entries={entries}
          dataLayer={dataLayer}
          selectedEntry={selectedEntry}
          setSelectedEntry={setSelectedEntry}
        />
      )}

      {view === 'list' && <div ref={tableRef} style={s.table}>
        {filtered.length === 0 ? (
          <div style={s.empty}>No requests captured yet</div>
        ) : (
          filtered.map((entry, i) => {
            const type = classifyEntry(entry);
            const eventName = getEventName(entry);
            const label = eventName ? `${entry.url?.split('?')[0].split('/').pop()} · ${eventName}` : entry.url;
            const isSelected = selectedEntry === entry;
            const isChecked = checkedIdxs.has(i);
            return (
              <div
                key={i}
                style={{ ...s.row(isSelected || isChecked), background: isChecked ? 'rgba(88,166,255,.07)' : isSelected ? 'var(--bg3)' : i % 2 === 0 ? 'transparent' : 'rgba(255,255,255,.015)', display: 'grid', gridTemplateColumns: '18px 68px 52px 1fr 48px 52px 20px' }}
                onClick={() => setSelectedEntry(isSelected ? null : entry)}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  style={{ accentColor: 'var(--accent)', cursor: 'pointer', marginTop: 1 }}
                  onChange={() => {}}
                  onClick={e => { e.stopPropagation(); setCheckedIdxs(prev => { const n = new Set(prev); isChecked ? n.delete(i) : n.add(i); return n; }); }}
                />
                <span style={{ ...s.cell, fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)' }}>{formatTime(entry)}</span>
                <span><span style={s.badge(type)}>{type}</span></span>
                <span style={s.urlCell} title={entry.url}>{label}</span>
                <span style={s.status(entry.status ?? 0)}>{entry.status ?? '—'}</span>
                <span style={s.ms}>{entry.duration != null ? `${Math.round(entry.duration)}ms` : '—'}</span>
                <span style={{ fontSize: 12 }}>{(entry.status ?? 0) >= 400 ? '🚩' : entry.duration > 1000 ? '🐢' : ''}</span>
              </div>
            );
          })
        )}
      </div>}
    </div>
  );
}
