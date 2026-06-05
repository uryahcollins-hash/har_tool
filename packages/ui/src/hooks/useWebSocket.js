import { useState, useEffect, useRef, useCallback } from 'react';

const WS_URL = 'ws://localhost:3001';

export function useWebSocket() {
  const [sessions,   setSessions]   = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [entries,    setEntries]    = useState([]);
  const [dataLayer,  setDataLayer]  = useState([]);
  const [steps,      setSteps]      = useState([]);  // recorder steps keyed by sessionId
  const wsRef = useRef(null);
  const reconnectTimer = useRef(null);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'ui:register' }));
      clearTimeout(reconnectTimer.current);
    };

    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      const { type, sessionId, entry, event: dlEvent, session, summary, step } = msg;

      switch (type) {
        case 'network:hit':
          setEntries(prev => [{ ...entry, sessionId }, ...prev]);
          break;

        case 'network:status':
          setEntries(prev => prev.map(e =>
            e.url === msg.payload?.url && e.sessionId === sessionId
              ? { ...e, status: msg.payload.status, statusText: msg.payload.statusText, duration: msg.payload.duration }
              : e
          ));
          break;

        case 'datalayer:push':
          setDataLayer(prev => [{ ...dlEvent, sessionId, ts: Date.now() }, ...prev]);
          break;

        case 'recorder:step':
          setSteps(prev => [...prev, { ...step, sessionId }]);
          break;

        case 'session:start':
          setSessions(prev => {
            const exists = prev.find(s => s.id === session?.id);
            return exists ? prev : [session, ...prev];
          });
          // Auto-select the new session so chat + detail panels work immediately
          if (session?.id) setActiveSession(session);
          break;

        case 'session:end':
          setSessions(prev => prev.map(s =>
            s.id === sessionId ? { ...s, status: 'complete', ...summary } : s
          ));
          break;

        default:
          break;
      }
    };

    ws.onclose = () => { reconnectTimer.current = setTimeout(connect, 3000); };
    ws.onerror = () => { ws.close(); };
  }, []);

  useEffect(() => {
    connect();
    return () => { clearTimeout(reconnectTimer.current); wsRef.current?.close(); };
  }, [connect]);

  const filteredEntries   = activeSession ? entries.filter(e => e.sessionId === activeSession.id)   : entries;
  const filteredDataLayer = activeSession ? dataLayer.filter(e => e.sessionId === activeSession.id) : dataLayer;
  const filteredSteps     = activeSession ? steps.filter(s => s.sessionId === activeSession.id)     : steps;

  function clearSteps()      { setSteps(prev => prev.filter(s => s.sessionId !== activeSession?.id)); }
  function deleteStep(index) {
    setSteps(prev => {
      const sessionSteps = prev.filter(s => s.sessionId === activeSession?.id);
      sessionSteps.splice(index, 1);
      return [...prev.filter(s => s.sessionId !== activeSession?.id), ...sessionSteps];
    });
  }

  return {
    sessions, activeSession, setActiveSession,
    entries: filteredEntries, dataLayer: filteredDataLayer,
    steps: filteredSteps, clearSteps, deleteStep,
  };
}
