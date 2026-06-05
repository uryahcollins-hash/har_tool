import { useState, useEffect, useRef } from 'react';

const QUICK_ACTIONS = [
  { label: '⚡ Scan anomalies',         prompt: '__scan__',        group: 'general' },
  { label: '🔒 Privacy & consent scan', prompt: '__privacy__',     group: 'privacy' },
  { label: '📋 Summarise session',      prompt: 'Give me a plain-English summary of what happened in this session — pages visited, key events fired, and anything notable.', group: 'general' },
  { label: '🍪 Check consent mode',     prompt: 'Perform a detailed Consent Mode v2 audit. Check: Is gcs present on all GA4 hits? What are the gcs values? Does consent fire before GA4? Are dma/dma_cps params present? Is the default state denied before user interaction?', group: 'privacy' },
  { label: '🍎 ITP / browser privacy',  prompt: 'Analyse this session for Apple ITP and browser privacy risks. Is _ga set via JavaScript (ITP 7-day cap)? Is FPID present? Any evidence of server-side GTM? What attribution data could be lost under Safari?', group: 'privacy' },
  { label: '🛡️ WAF / ad blockers',      prompt: 'Check for WAF, bot management, and ad blocker impact. Are there Cloudflare, DataDome, or PerimeterX cookies? Did any GA4 or GTM requests fail? Is there evidence of analytics being blocked?', group: 'privacy' },
  { label: '🔄 SPA integrity',          prompt: 'Audit SPA analytics integrity. Does every gtm.historyChange event produce exactly one page_view within 3 seconds? Is the client ID (cid) consistent across all hits? Are page_location params accurate after route changes?', group: 'spa' },
  { label: '🎯 Attribution check',      prompt: 'Check attribution integrity. Are UTM params captured on the landing page_view? Is the cross-domain _gl linker present if multiple domains are involved? What is the traffic source for this session?', group: 'attribution' },
  { label: '📋 Explain dataLayer',      prompt: 'Walk me through the dataLayer events in chronological order and explain what each one is doing and why it matters for analytics.', group: 'general' },
];

const s = {
  // Floating button
  fab: { position: 'fixed', bottom: 24, right: 24, width: 48, height: 48, borderRadius: '50%', background: 'var(--accent)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, boxShadow: '0 4px 16px rgba(0,0,0,.4)', zIndex: 100, transition: 'transform .15s' },
  badge: { position: 'absolute', top: -2, right: -2, width: 14, height: 14, borderRadius: '50%', background: 'var(--red)', border: '2px solid var(--bg)', animation: 'pulse 1.4s ease-in-out infinite' },

  // Overlay
  overlay: { position: 'fixed', bottom: 84, right: 24, width: 420, height: 580, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 10, display: 'flex', flexDirection: 'column', overflow: 'hidden', zIndex: 99, boxShadow: '0 8px 32px rgba(0,0,0,.5)' },
  header: { padding: '10px 14px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 },
  headerTitle: { fontSize: 13, fontWeight: 700, color: 'var(--text)', flex: 1 },
  sessionTag: { fontSize: 10, padding: '2px 7px', background: 'rgba(88,166,255,.12)', color: 'var(--accent)', borderRadius: 4, fontFamily: 'var(--mono)' },
  closeBtn: { background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', fontSize: 16, lineHeight: 1 },
  scanBtn: { fontSize: 11, padding: '3px 8px', background: 'rgba(63,185,80,.12)', color: 'var(--green)', border: '1px solid rgba(63,185,80,.25)', borderRadius: 4, cursor: 'pointer', fontWeight: 600, flexShrink: 0 },

  // Messages
  messages: { flex: 1, overflowY: 'auto', padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 10 },
  msg: (role) => ({
    maxWidth: '88%',
    alignSelf: role === 'user' ? 'flex-end' : 'flex-start',
    background: role === 'user' ? 'rgba(88,166,255,.15)' : 'var(--bg3)',
    border: `1px solid ${role === 'user' ? 'rgba(88,166,255,.25)' : 'var(--border)'}`,
    borderRadius: role === 'user' ? '10px 10px 2px 10px' : '10px 10px 10px 2px',
    padding: '8px 11px',
    fontSize: 12,
    lineHeight: 1.6,
    color: 'var(--text)',
  }),
  proactiveCard: { background: 'rgba(63,185,80,.06)', border: '1px solid rgba(63,185,80,.2)', borderRadius: 8, padding: '10px 12px', fontSize: 12, lineHeight: 1.7, color: 'var(--text)' },
  proactiveHeader: { fontSize: 11, fontWeight: 700, color: 'var(--green)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 },
  thinking: { color: 'var(--text3)', fontStyle: 'italic', fontSize: 11, padding: '4px 0' },

  // Quick actions
  quickActions: { padding: '6px 14px', display: 'flex', flexWrap: 'wrap', gap: 5, borderTop: '1px solid var(--border)', flexShrink: 0 },
  qBtn: { fontSize: 10, padding: '3px 8px', background: 'var(--bg3)', color: 'var(--text2)', border: '1px solid var(--border)', borderRadius: 12, cursor: 'pointer', whiteSpace: 'nowrap' },

  // Input
  inputRow: { padding: '8px 14px 12px', display: 'flex', gap: 7, borderTop: '1px solid var(--border)', flexShrink: 0 },
  input: { flex: 1, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: '7px 10px', color: 'var(--text)', fontSize: 12, outline: 'none', fontFamily: 'var(--sans)', resize: 'none', lineHeight: 1.5 },
  sendBtn: (disabled) => ({ padding: '7px 12px', background: disabled ? 'var(--bg3)' : 'var(--accent)', color: disabled ? 'var(--text3)' : '#000', border: 'none', borderRadius: 6, cursor: disabled ? 'default' : 'pointer', fontWeight: 700, fontSize: 12, flexShrink: 0 }),

  empty: { color: 'var(--text3)', fontSize: 12, textAlign: 'center', padding: '24px 0', lineHeight: 1.8 },
};

function MarkdownText({ text }) {
  // Minimal markdown: bold, code, headers, bullet points
  const html = text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/^#{1,3} (.+)$/gm, '<strong>$1</strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code style="background:rgba(255,255,255,.08);padding:1px 4px;border-radius:3px;font-family:var(--mono);font-size:11px">$1</code>')
    .replace(/^[-*] (.+)$/gm, '• $1')
    .replace(/\n/g, '<br>');
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

export default function ChatPanel({ activeSession, sessions, askRef, onSwitchSession }) {
  const [open, setOpen]         = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput]       = useState('');
  const [streaming, setStreaming] = useState(false);
  const [proactive, setProactive] = useState(null);
  const [hasNew, setHasNew]     = useState(false);
  const [showSessionPicker, setShowSessionPicker] = useState(false);
  const [queued, setQueued]     = useState('');  // question staged before session exists
  const messagesEndRef           = useRef(null);
  const inputRef                 = useRef(null);
  const historyRef               = useRef([]);  // raw history for API

  // Listen for proactive scan results via WebSocket
  useEffect(() => {
    const ws = new WebSocket('ws://localhost:3001');
    ws.onopen = () => ws.send(JSON.stringify({ type: 'ui:register' }));
    ws.onmessage = ({ data }) => {
      let msg; try { msg = JSON.parse(data); } catch { return; }
      if (msg.type === 'chat:proactive' && msg.sessionId === activeSession?.id) {
        setProactive(msg.markdown);
        setHasNew(true);
      }
    };
    ws.onerror = () => {};
    return () => ws.close();
  }, [activeSession?.id]);

  // When a session becomes available, fire any queued question
  const prevSessionId = useRef(null);
  useEffect(() => {
    if (activeSession?.id && activeSession.id !== prevSessionId.current) {
      prevSessionId.current = activeSession.id;
      setMessages([]);
      setProactive(null);
      setHasNew(false);
      historyRef.current = [];
      if (queued.trim()) {
        setOpen(true);
        const q = queued;
        setQueued('');
        setInput('');
        setTimeout(() => sendMessage(q), 200);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession?.id]);

  useEffect(() => {
    if (open) {
      setHasNew(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  // Expose sendMessage via ref so NetworkFeed / DetailPanel "Ask AI" can trigger it
  useEffect(() => {
    if (askRef) {
      askRef.current = (prompt, pills) => {
        setOpen(true);
        setTimeout(() => sendMessage(prompt, pills), 100);
      };
    }
  });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  async function runScan() {
    if (!activeSession?.id || streaming) return;
    setStreaming(true);
    setMessages(prev => [...prev, { role: 'assistant', content: '', isStreaming: true, isScan: true }]);
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/scan`, { method: 'POST' });
      const { markdown } = await res.json();
      setMessages(prev => prev.map((m, i) =>
        i === prev.length - 1 ? { role: 'assistant', content: markdown, isScan: true } : m
      ));
    } catch (err) {
      setMessages(prev => prev.map((m, i) =>
        i === prev.length - 1 ? { role: 'assistant', content: `Error: ${err.message}` } : m
      ));
    } finally {
      setStreaming(false);
    }
  }

  async function runPrivacy() {
    if (!activeSession?.id || streaming) return;
    setStreaming(true);
    setMessages(prev => [...prev, { role: 'assistant', content: '', isStreaming: true, isScan: true }]);
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/privacy-scan`, { method: 'POST' });
      const { findings, markdown, error } = await res.json();
      if (error) throw new Error(error);
      let content = '';
      if (findings?.length > 0) {
        const bySeverity = { error: [], warn: [], info: [] };
        findings.forEach(f => (bySeverity[f.severity] ?? bySeverity.info).push(f));
        content += `## Deterministic Checks (${findings.length} finding${findings.length !== 1 ? 's' : ''})\n\n`;
        ['error','warn','info'].forEach(sev => {
          bySeverity[sev].forEach(f => {
            const icon = sev === 'error' ? '🔴' : sev === 'warn' ? '🟡' : '🔵';
            content += `${icon} **${f.check}**\n${f.detail}\n*Fix: ${f.fix}*\n\n`;
          });
        });
        content += '---\n\n';
      }
      content += markdown ?? '';
      setMessages(prev => prev.map((m, i) =>
        i === prev.length - 1 ? { role: 'assistant', content, isScan: true } : m
      ));
    } catch (err) {
      setMessages(prev => prev.map((m, i) =>
        i === prev.length - 1 ? { role: 'assistant', content: `Error: ${err.message}` } : m
      ));
    } finally {
      setStreaming(false);
    }
  }

  async function sendMessage(text, eventPills) {
    const msg = text.trim();
    if (!msg || streaming) return;
    if (!activeSession?.id) {
      setOpen(true);
      setMessages([{ role: 'assistant', content: 'No session selected. Start a capture or click a session in the sidebar first.' }]);
      return;
    }
    if (msg === '__scan__')    { runScan();    return; }
    if (msg === '__privacy__') { runPrivacy(); return; }

    setInput('');
    const userMsg = { role: 'user', content: msg, pills: eventPills };
    setMessages(prev => [...prev, userMsg, { role: 'assistant', content: '', isStreaming: true }]);

    let full = '';
    try {
      setStreaming(true);
      const res = await fetch(`/api/sessions/${activeSession.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg, history: historyRef.current }),
      });

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value).split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const payload = line.slice(6);
          if (payload === '[DONE]') break;
          try {
            const { text, error } = JSON.parse(payload);
            if (error) throw new Error(error);
            if (text) {
              full += text;
              setMessages(prev => prev.map((m, i) =>
                i === prev.length - 1 ? { ...m, content: full, isStreaming: true } : m
              ));
            }
          } catch { /* skip malformed chunk */ }
        }
      }

      historyRef.current = [
        ...historyRef.current,
        { role: 'user', content: msg },
        { role: 'assistant', content: full },
      ];
      setMessages(prev => prev.map((m, i) =>
        i === prev.length - 1 ? { role: 'assistant', content: full } : m
      ));
    } catch (err) {
      setMessages(prev => prev.map((m, i) =>
        i === prev.length - 1 ? { role: 'assistant', content: `Error: ${err.message}` } : m
      ));
    } finally {
      setStreaming(false);
    }
  }

  function handleKey(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input); }
  }

  const noSession = !activeSession;

  return (
    <>
      <style>{`@keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(248,81,73,.6)}50%{box-shadow:0 0 0 4px rgba(248,81,73,0)}}`}</style>

      {/* Floating button */}
      <button style={s.fab} onClick={() => setOpen(v => !v)} title="Analytics AI Chat">
        {open ? '✕' : '💬'}
        {hasNew && !open && <span style={s.badge} />}
      </button>

      {/* Chat overlay */}
      {open && (
        <div style={s.overlay}>
          <div style={s.header}>
            <span style={s.headerTitle}>Analytics AI</span>
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setShowSessionPicker(v => !v)}
                title="Switch session"
                style={{ fontSize: 10, padding: '2px 7px', background: activeSession ? 'rgba(88,166,255,.12)' : 'rgba(248,81,73,.12)', color: activeSession ? 'var(--accent)' : 'var(--red)', border: `1px solid ${activeSession ? 'rgba(88,166,255,.3)' : 'rgba(248,81,73,.3)'}`, borderRadius: 4, cursor: 'pointer', fontFamily: 'var(--mono)', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {activeSession ? activeSession.id : 'no session ▾'}
                {activeSession && ' ▾'}
              </button>
              {showSessionPicker && sessions.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 6, zIndex: 200, minWidth: 180, boxShadow: '0 4px 16px rgba(0,0,0,.4)', overflow: 'hidden' }}>
                  {sessions.map(s_ => (
                    <button key={s_.id} onClick={() => { onSwitchSession?.(s_); setShowSessionPicker(false); }} style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '7px 10px', background: s_.id === activeSession?.id ? 'var(--bg3)' : 'transparent', border: 'none', color: 'var(--text)', fontSize: 11, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--mono)' }}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: s_.status === 'active' ? 'var(--red)' : 'var(--green)', flexShrink: 0, display: 'inline-block' }} />
                      {s_.id}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {activeSession && !streaming && (
              <button style={s.scanBtn} onClick={runScan} title="Run proactive anomaly scan">⚡ Scan</button>
            )}
            <button style={s.closeBtn} onClick={() => { setOpen(false); setShowSessionPicker(false); }}>✕</button>
          </div>

          <div style={s.messages}>
            {noSession && (
              <div style={s.empty}>
                No session selected<br />
                <span style={{ fontSize: 11 }}>Start a capture or pick a session below</span>
                {sessions.length > 0 && (
                  <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {sessions.map(s_ => (
                      <button key={s_.id} onClick={() => onSwitchSession?.(s_)} style={{ fontSize: 11, padding: '4px 10px', background: 'var(--bg3)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 5, cursor: 'pointer' }}>
                        <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: s_.status === 'active' ? 'var(--red)' : 'var(--green)', marginRight: 6 }} />
                        {s_.id}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Proactive scan result shown at top */}
            {proactive && messages.length === 0 && (
              <div style={s.proactiveCard}>
                <div style={s.proactiveHeader}><span>⚡</span> Proactive scan complete</div>
                <MarkdownText text={proactive} />
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i} style={{ ...s.msg(msg.role), display: 'block' }}>
                {/* Event context pills for Ask AI messages */}
                {msg.pills?.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
                    {msg.pills.map((p, pi) => (
                      <span key={pi} style={{ fontSize: 10, padding: '2px 7px', background: 'rgba(88,166,255,.18)', color: 'var(--accent)', borderRadius: 10, fontFamily: 'var(--mono)', fontWeight: 600 }}>
                        {p.label}{p.status ? ` · ${p.status}` : ''}{p.duration ? ` · ${Math.round(p.duration)}ms` : ''}
                      </span>
                    ))}
                  </div>
                )}
                {msg.isStreaming && !msg.content
                  ? <span style={s.thinking}>Thinking…</span>
                  : <MarkdownText text={msg.content} />
                }
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick action chips */}
          {!noSession && messages.length === 0 && (
            <div style={s.quickActions}>
              {QUICK_ACTIONS.map(a => (
                <button key={a.label} style={{
                  ...s.qBtn,
                  ...(a.group === 'privacy' ? { borderColor: 'rgba(210,153,34,.3)', color: 'var(--amber)' } : {}),
                  ...(a.group === 'spa' || a.group === 'attribution' ? { borderColor: 'rgba(188,140,255,.3)', color: '#bc8cff' } : {}),
                }} onClick={() => sendMessage(a.prompt)}>{a.label}</button>
              ))}
            </div>
          )}

          <div style={s.inputRow}>
            <textarea
              ref={inputRef}
              style={s.input}
              rows={2}
              placeholder={noSession ? 'Type a question — it will fire when capture starts…' : 'Ask anything about this session…'}
              value={noSession ? queued : input}
              onChange={e => noSession ? setQueued(e.target.value) : setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (noSession) { /* queued — will fire on session start */ }
                  else sendMessage(input);
                }
              }}
              disabled={streaming}
            />
            {noSession
              ? queued.trim()
                ? <button style={{ ...s.sendBtn(false), background: 'rgba(210,153,34,.2)', color: 'var(--amber)', border: '1px solid rgba(210,153,34,.4)' }} onClick={() => setQueued('')} title="Clear queued question">✕</button>
                : <button style={s.sendBtn(true)} disabled>↑</button>
              : <button style={s.sendBtn(!input.trim() || streaming)} onClick={() => sendMessage(input)} disabled={!input.trim() || streaming}>↑</button>
            }
          </div>
          {noSession && queued.trim() && (
            <div style={{ padding: '4px 14px 8px', fontSize: 10, color: 'var(--amber)' }}>
              ⏳ Queued — will send when a session starts
            </div>
          )}
        </div>
      )}
    </>
  );
}
