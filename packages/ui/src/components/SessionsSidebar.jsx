import { useState, useEffect } from 'react';

const s = {
  root: { width: 220, minWidth: 220, background: 'var(--bg2)', borderRight: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  header: { padding: '8px 10px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  tabs: { display: 'flex', flex: 1, background: 'var(--bg)', borderRadius: 5, overflow: 'hidden', border: '1px solid var(--border)' },
  tab: (active) => ({ flex: 1, padding: '3px 0', fontSize: 11, fontWeight: 600, cursor: 'pointer', border: 'none', background: active ? 'var(--accent)' : 'transparent', color: active ? '#000' : 'var(--text3)', textAlign: 'center' }),
  newBtn: { fontSize: 11, padding: '3px 8px', background: 'var(--accent)', color: '#000', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600, flexShrink: 0 },
  list: { flex: 1, overflowY: 'auto', padding: '4px 0' },

  // session items
  item: (active) => ({ padding: '6px 10px', cursor: 'pointer', background: active ? 'var(--bg3)' : 'transparent', borderLeft: active ? '2px solid var(--accent)' : '2px solid transparent', display: 'flex', alignItems: 'center', gap: 7 }),
  dot: (status) => ({ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: status === 'complete' ? 'var(--green)' : 'var(--red)', animation: status !== 'complete' ? 'pulse 1.4s ease-in-out infinite' : 'none' }),
  itemName: { fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 },
  itemMeta: { fontSize: 10, color: 'var(--text3)', flexShrink: 0 },
  stopBtn: { fontSize: 10, padding: '1px 5px', background: 'rgba(248,81,73,.15)', color: 'var(--red)', border: '1px solid rgba(248,81,73,.3)', borderRadius: 3, cursor: 'pointer', flexShrink: 0 },

  // saved items
  savedItem: { padding: '6px 10px', borderLeft: '2px solid transparent', display: 'flex', alignItems: 'center', gap: 6, borderBottom: '1px solid rgba(48,54,61,.4)' },
  savedName: { fontSize: 12, color: 'var(--text)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  savedUrl: { fontSize: 10, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 },
  runBtn: { fontSize: 10, padding: '2px 7px', background: 'rgba(88,166,255,.12)', color: 'var(--accent)', border: '1px solid rgba(88,166,255,.3)', borderRadius: 3, cursor: 'pointer', flexShrink: 0, fontWeight: 600 },
  delBtn: { fontSize: 10, padding: '2px 5px', background: 'transparent', color: 'var(--text3)', border: '1px solid var(--border)', borderRadius: 3, cursor: 'pointer', flexShrink: 0 },
  runAllBar: { padding: '6px 10px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 6, alignItems: 'center' },
  runAllBtn: (busy) => ({ flex: 1, padding: '5px 0', background: busy ? 'var(--bg3)' : 'var(--accent)', color: busy ? 'var(--text2)' : '#000', border: busy ? '1px solid var(--border)' : 'none', borderRadius: 4, cursor: busy ? 'default' : 'pointer', fontWeight: 700, fontSize: 12 }),
  progress: { fontSize: 10, color: 'var(--text2)', textAlign: 'center', padding: '4px 0' },

  // form
  formWrap: { padding: '8px 10px', borderTop: '1px solid var(--border)', background: 'var(--bg3)' },
  input: { width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 4, padding: '4px 7px', color: 'var(--text)', fontSize: 12, marginBottom: 5, outline: 'none', fontFamily: 'var(--sans)' },
  formBtns: { display: 'flex', gap: 5 },
  startBtn: (loading) => ({ flex: 1, padding: '5px 0', background: loading ? 'var(--bg)' : 'var(--accent)', color: loading ? 'var(--text2)' : '#000', border: loading ? '1px solid var(--border)' : 'none', borderRadius: 4, cursor: loading ? 'default' : 'pointer', fontWeight: 600, fontSize: 12 }),
  saveBtn: { padding: '5px 8px', background: 'transparent', color: 'var(--text2)', border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer', fontSize: 12 },
  error: { fontSize: 10, color: 'var(--red)', marginTop: 4, lineHeight: 1.4 },
  empty: { padding: '16px 10px', color: 'var(--text3)', fontSize: 11, textAlign: 'center' },
};

const pulseKeyframes = `@keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(248,81,73,.6)}50%{box-shadow:0 0 0 4px rgba(248,81,73,0)}}`;

export default function SessionsSidebar({ sessions, activeSession, setActiveSession, onNewSession, onDeleteSession }) {
  const [tab, setTab]           = useState('sessions');  // 'sessions' | 'saved'
  const [showForm, setShowForm] = useState(false);
  const [url, setUrl]           = useState('');
  const [name, setName]         = useState('');
  const [username, setUsername]   = useState('');
  const [password, setPassword]   = useState('');
  const [showAuth, setShowAuth]   = useState(false);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const [capturing, setCapturing] = useState(new Set());
  const [saved, setSaved]       = useState([]);
  const [runAllBusy, setRunAllBusy] = useState(false);
  const [runAllProgress, setRunAllProgress] = useState(null); // { index, total, name }

  // Load sessions + saved on mount
  useEffect(() => {
    fetch('/api/sessions').then(r => r.json()).then(d => { if (Array.isArray(d)) onNewSession?.(d); }).catch(() => {});
    fetch('/api/saved').then(r => r.json()).then(d => { if (Array.isArray(d)) setSaved(d); }).catch(() => {});
  }, []);

  // Handle WS broadcasts for capture lifecycle + saved updates
  useEffect(() => {
    function handleStorage(e) {
      // We receive WS messages via the useWebSocket hook through session state.
      // For saved:updated / runall:* we need a direct WS listener here.
    }
    const ws = new WebSocket('ws://localhost:3001');
    ws.onopen = () => ws.send(JSON.stringify({ type: 'ui:register' }));
    ws.onmessage = ({ data }) => {
      let msg; try { msg = JSON.parse(data); } catch { return; }
      if (msg.type === 'saved:updated')  setSaved(msg.saved ?? []);
      if (msg.type === 'capture:started') setCapturing(p => new Set([...p, msg.sessionId]));
      if (msg.type === 'capture:stopped') setCapturing(p => { const n = new Set(p); n.delete(msg.sessionId); return n; });
      if (msg.type === 'runall:start')    { setRunAllBusy(true); setRunAllProgress({ index: 0, total: msg.total, name: '' }); }
      if (msg.type === 'runall:progress') setRunAllProgress({ index: msg.index + 1, total: msg.total, name: msg.name });
      if (msg.type === 'runall:done')     { setRunAllBusy(false); setRunAllProgress(null); }
    };
    ws.onerror = () => {};
    return () => ws.close();
  }, []);

  async function handleStart(e) {
    e.preventDefault();
    if (!url || !name || loading) return;
    setError('');
    setLoading(true);
    try {
      // If a session with this name is already capturing, append a short timestamp
      const sessionId = capturing.has(name) ? `${name}-${Date.now().toString().slice(-6)}` : name;
      const res = await fetch('/api/capture/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, session: sessionId, username: username || undefined, password: password || undefined }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Failed to start'); return; }
      setCapturing(prev => new Set([...prev, sessionId]));
      setShowForm(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!url || !name) return;
    const res = await fetch('/api/saved', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, url, username: username || undefined, password: password || undefined }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Failed to save'); return; }
    setSaved(prev => [...prev.filter(s => s.name !== name), data]);
    setTab('saved');
  }

  async function handleDelete(savedName) {
    await fetch(`/api/saved/${encodeURIComponent(savedName)}`, { method: 'DELETE' });
    setSaved(prev => prev.filter(s => s.name !== savedName));
  }

  async function handleDeleteSession(sessionId) {
    await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }).catch(() => {});
    onDeleteSession?.(sessionId);
  }

  async function handleRunOne(savedName) {
    await fetch(`/api/saved/${encodeURIComponent(savedName)}/run`, { method: 'POST' });
  }

  async function handleRunAll() {
    if (runAllBusy) return;
    setRunAllBusy(true);
    await fetch('/api/saved/run-all', { method: 'POST' }).catch(() => { setRunAllBusy(false); });
  }

  async function handleStop(sessionId) {
    await fetch(`/api/capture/stop/${sessionId}`, { method: 'POST' }).catch(() => {});
    setCapturing(prev => { const n = new Set(prev); n.delete(sessionId); return n; });
  }

  return (
    <div style={s.root}>
      <style>{pulseKeyframes}</style>

      <div style={s.header}>
        <div style={s.tabs}>
          <button style={s.tab(tab === 'sessions')} onClick={() => setTab('sessions')}>Sessions</button>
          <button style={s.tab(tab === 'saved')}    onClick={() => setTab('saved')}>Saved {saved.length > 0 && `(${saved.length})`}</button>
        </div>
        <label title="Import HAR from Chrome DevTools (Network → Export HAR)" style={{ ...s.newBtn, cursor: 'pointer', background: 'var(--bg3)', color: 'var(--text2)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center' }}>
          ⬆ HAR
          <input type="file" accept=".har,application/json" style={{ display: 'none' }} onChange={async e => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = '';
            try {
              const text = await file.text();
              const har  = JSON.parse(text);
              const name = file.name.replace(/\.har$/i, '').replace(/[^a-z0-9_-]/gi, '-').slice(0, 40);
              const res  = await fetch(`/api/sessions/import?name=${encodeURIComponent(name)}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(har),
              });
              const data = await res.json();
              if (!res.ok) { alert(data.error ?? 'Import failed'); return; }
              setTab('sessions');
            } catch (err) { alert('Failed to parse HAR: ' + err.message); }
          }} />
        </label>
        <button style={s.newBtn} onClick={() => { setShowForm(v => !v); setError(''); }}>
          {showForm ? '✕' : '+ New'}
        </button>
      </div>

      {/* Sessions tab */}
      {tab === 'sessions' && (
        <div style={s.list}>
          {sessions.length === 0
            ? <div style={s.empty}>No sessions yet</div>
            : sessions.map(session => (
              <div key={session.id} style={s.item(activeSession?.id === session.id)} onClick={() => setActiveSession(session)}>
                <span style={s.dot(session.status)} />
                <span style={s.itemName} title={session.id}>{session.id}</span>
                {capturing.has(session.id)
                  ? <button style={s.stopBtn} onClick={e => { e.stopPropagation(); handleStop(session.id); }}>Stop</button>
                  : <span style={s.itemMeta}>{session.entryCount ?? 0}</span>
                }
                <button style={s.delBtn} onClick={e => { e.stopPropagation(); handleDeleteSession(session.id); }} title="Remove session">✕</button>
              </div>
            ))
          }
        </div>
      )}

      {/* Saved tab */}
      {tab === 'saved' && (
        <>
          <div style={s.runAllBar}>
            <button style={s.runAllBtn(runAllBusy)} onClick={handleRunAll} disabled={runAllBusy || saved.length === 0}>
              {runAllBusy ? '⏳ Running…' : '▶▶ Run all'}
            </button>
          </div>
          {runAllProgress && (
            <div style={s.progress}>
              {runAllProgress.name} — {runAllProgress.index} / {runAllProgress.total}
            </div>
          )}
          <div style={s.list}>
            {saved.length === 0
              ? <div style={s.empty}>No saved sessions yet.{'\n'}Fill the form and click Save.</div>
              : saved.map(s_ => (
                <div key={s_.name} style={s.savedItem}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={s.savedName} title={s_.name}>{s_.name}</div>
                    <div style={s.savedUrl} title={s_.url}>{s_.url}</div>
                  </div>
                  <button style={s.runBtn} onClick={() => handleRunOne(s_.name)}>▶</button>
                  <button style={s.delBtn} onClick={() => handleDelete(s_.name)}>✕</button>
                </div>
              ))
            }
          </div>
        </>
      )}

      {/* New capture form */}
      {showForm && (
        <div style={s.formWrap}>
          <form onSubmit={handleStart}>
            <input style={s.input} placeholder="https://example.com" value={url} onChange={e => setUrl(e.target.value)} />
            <input style={s.input} placeholder="session-name" value={name} onChange={e => setName(e.target.value)} />
            <div style={{ marginBottom: 5 }}>
              <span style={{ fontSize: 10, color: 'var(--text3)', cursor: 'pointer' }} onClick={() => setShowAuth(v => !v)}>
                {showAuth ? '▾' : '▸'} Basic Auth (optional)
              </span>
              {showAuth && (
                <>
                  <input style={{ ...s.input, marginTop: 5 }} placeholder="Username" value={username} onChange={e => setUsername(e.target.value)} autoComplete="off" />
                  <input style={s.input} placeholder="Password" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="off" />
                </>
              )}
            </div>
            <div style={s.formBtns}>
              <button type="submit" style={s.startBtn(loading)} disabled={loading}>
                {loading ? 'Starting…' : '▶ Start'}
              </button>
              <button type="button" style={s.saveBtn} onClick={handleSave} title="Save for later">
                Save
              </button>
            </div>
            {error && <div style={s.error}>{error}</div>}
          </form>
        </div>
      )}
    </div>
  );
}
