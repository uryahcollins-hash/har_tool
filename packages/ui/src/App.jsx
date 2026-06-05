import { useState, useRef, useEffect } from 'react';
import { useWebSocket } from './hooks/useWebSocket.js';
import SessionsSidebar from './components/SessionsSidebar.jsx';
import NetworkFeed from './components/NetworkFeed.jsx';
import DetailPanel from './components/DetailPanel.jsx';
import StepRecorder from './components/StepRecorder.jsx';
import ChatPanel from './components/ChatPanel.jsx';

const s = {
  header: { height: 40, background: 'var(--bg2)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', padding: '0 16px', gap: 10, flexShrink: 0 },
  logo: { fontSize: 13, fontWeight: 700, color: 'var(--text)', letterSpacing: '0.02em' },
  tag: { fontSize: 10, padding: '2px 7px', background: 'rgba(88,166,255,.12)', color: 'var(--accent)', borderRadius: 4, fontWeight: 600 },
  body: { flex: 1, display: 'flex', overflow: 'hidden' },
  center: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
};

export default function App() {
  const {
    sessions, activeSession, setActiveSession,
    entries, dataLayer,
    steps, clearSteps, deleteStep,
  } = useWebSocket();

  const [selectedEntry, setSelectedEntry] = useState(null);
  const [sessionList, setSessionList]     = useState([]);
  const [tokens, setTokens]               = useState({ promptTokens: 0, completionTokens: 0, calls: 0 });
  const chatAskRef = useRef(null);

  // Load initial token totals + listen for updates via WS
  useEffect(() => {
    fetch('/api/tokens').then(r => r.json()).then(setTokens).catch(() => {});
    const ws = new WebSocket('ws://localhost:3001');
    ws.onopen = () => ws.send(JSON.stringify({ type: 'ui:register' }));
    ws.onmessage = ({ data }) => {
      try {
        const msg = JSON.parse(data);
        if (msg.type === 'tokens:update') setTokens({ promptTokens: msg.promptTokens, completionTokens: msg.completionTokens, calls: msg.calls });
      } catch {}
    };
    ws.onerror = () => {};
    return () => ws.close();
  }, []);

  const allSessions = [...sessions, ...sessionList].reduce((acc, s) => {
    if (!acc.find(x => x.id === s.id)) acc.push(s);
    return acc;
  }, []);

  const isRecording  = activeSession?.status === 'active';
  const showRecorder = isRecording || steps.length > 0;

  function handleAskAI(selectedEntries) {
    const pills = selectedEntries.map(e => {
      try {
        const params = Object.fromEntries(new URL(e.url).searchParams);
        return { label: params.en ?? e.url.split('?')[0].split('/').pop(), status: e.status, duration: e.duration };
      } catch { return { label: e.url, status: e.status }; }
    });
    const summary = selectedEntries.map(e => {
      try {
        const params = Object.fromEntries(new URL(e.url).searchParams);
        return `- ${params.en ?? e.url.split('?')[0].split('/').pop()} (${e.url.split('?')[0]}) status=${e.status ?? '?'} ${e.duration != null ? e.duration + 'ms' : ''}\n  params: ${JSON.stringify(Object.fromEntries(Object.entries(params).filter(([k]) => ['en','tid','cid','gcs','ep.page_location','ep.page_title','ep.item_id','ep.item_name','ep.value'].includes(k))))}`;
      } catch { return `- ${e.url}`; }
    }).join('\n');
    const prompt = `I've selected ${selectedEntries.length} network event(s):\n\n${summary}\n\nCan you analyse them and tell me if there are any issues or anything notable?`;
    chatAskRef.current?.(prompt, pills);
  }

  function handleSessionDelete(sessionId) {
    setSessionList(prev => prev.filter(s => s.id !== sessionId));
    if (activeSession?.id === sessionId) {
      setActiveSession(null);
      setSelectedEntry(null);
    }
  }

  return (
    <>
      <div style={s.header}>
        <span style={s.logo}>HAR QA Tool</span>
        <span style={s.tag}>GA4 · GTM</span>
        {activeSession && (
          <span style={{ fontSize: 11, color: 'var(--text2)' }}>
            Session: <span style={{ color: 'var(--text)', fontFamily: 'var(--mono)' }}>{activeSession.id}</span>
            {activeSession.status === 'active' && (
              <span style={{ marginLeft: 8, fontSize: 10, color: 'var(--red)', fontWeight: 600 }}>● REC</span>
            )}
          </span>
        )}
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span title={`${tokens.calls} LLM call${tokens.calls !== 1 ? 's' : ''} — ${tokens.promptTokens.toLocaleString()} in / ${tokens.completionTokens.toLocaleString()} out`} style={{ fontSize: 10, padding: '2px 8px', background: 'rgba(188,140,255,.1)', color: '#bc8cff', border: '1px solid rgba(188,140,255,.25)', borderRadius: 4, fontFamily: 'var(--mono)', cursor: 'default', whiteSpace: 'nowrap' }}>
            🪙 {(tokens.promptTokens + tokens.completionTokens).toLocaleString()} tokens · {tokens.calls} call{tokens.calls !== 1 ? 's' : ''}
          </span>
        </span>
      </div>

      <div style={s.body}>
        <SessionsSidebar
          sessions={allSessions}
          activeSession={activeSession}
          setActiveSession={(s) => { setActiveSession(s); setSelectedEntry(null); }}
          onNewSession={(updater) => {
            if (typeof updater === 'function') {
              setSessionList(prev => {
                const next = updater(prev);
                if (activeSession && !next.find(s => s.id === activeSession.id)) {
                  setActiveSession(null);
                }
                return next;
              });
            } else {
              setSessionList(updater);
            }
          }}
          onDeleteSession={handleSessionDelete}
        />

        <div style={s.center}>
          <NetworkFeed
            entries={entries}
            dataLayer={dataLayer}
            selectedEntry={selectedEntry}
            setSelectedEntry={setSelectedEntry}
            onAskAI={handleAskAI}
          />
          {showRecorder && (
            <StepRecorder
              steps={steps}
              sessionId={activeSession?.id}
              activeSession={activeSession}
              onClear={clearSteps}
              onDelete={deleteStep}
            />
          )}
        </div>

        {selectedEntry && (
          <DetailPanel
            entry={selectedEntry}
            dataLayer={dataLayer}
            activeSession={activeSession}
            onAskAI={handleAskAI}
          />
        )}
      </div>

      <ChatPanel
        activeSession={activeSession}
        sessions={allSessions}
        askRef={chatAskRef}
        onSwitchSession={(s) => { setActiveSession(s); setSelectedEntry(null); }}
      />
    </>
  );
}
