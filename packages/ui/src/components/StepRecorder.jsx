import { useState } from 'react';

const ACTION_STYLE = {
  goto:   { bg: 'rgba(88,166,255,.12)',   color: '#58a6ff', label: 'GOTO'   },
  click:  { bg: 'rgba(63,185,80,.12)',    color: '#3fb950', label: 'CLICK'  },
  fill:   { bg: 'rgba(210,153,34,.12)',   color: '#d29922', label: 'FILL'   },
  scroll: { bg: 'rgba(188,140,255,.12)',  color: '#bc8cff', label: 'SCROLL' },
  wait:   { bg: 'rgba(139,148,158,.12)',  color: '#8b949e', label: 'WAIT'   },
};

const s = {
  root: { borderTop: '1px solid var(--border)', background: 'var(--bg2)', display: 'flex', flexDirection: 'column', maxHeight: 220 },
  header: { padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid var(--border)', flexShrink: 0 },
  title: { fontSize: 11, fontWeight: 600, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '0.06em', flex: 1 },
  recDot: { width: 7, height: 7, borderRadius: '50%', background: 'var(--red)', animation: 'pulse 1.4s ease-in-out infinite', flexShrink: 0 },
  count: { fontSize: 11, color: 'var(--text3)' },
  saveBtn: (busy) => ({ padding: '3px 10px', fontSize: 11, fontWeight: 600, background: busy ? 'var(--bg3)' : 'var(--green)', color: busy ? 'var(--text3)' : '#000', border: 'none', borderRadius: 4, cursor: busy ? 'default' : 'pointer' }),
  clearBtn: { padding: '3px 8px', fontSize: 11, background: 'transparent', color: 'var(--text3)', border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer' },
  list: { overflowY: 'auto', flex: 1, padding: '4px 0' },
  row: { display: 'flex', alignItems: 'center', gap: 7, padding: '3px 12px' },
  badge: (action) => { const st = ACTION_STYLE[action] ?? ACTION_STYLE.wait; return { background: st.bg, color: st.color, borderRadius: 3, padding: '1px 5px', fontSize: 10, fontWeight: 700, fontFamily: 'var(--mono)', flexShrink: 0, minWidth: 42, textAlign: 'center' }; },
  label: { fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--text)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  ts: { fontSize: 10, color: 'var(--text3)', flexShrink: 0 },
  delBtn: { fontSize: 10, padding: '1px 4px', background: 'transparent', color: 'var(--text3)', border: 'none', cursor: 'pointer', flexShrink: 0, lineHeight: 1 },
  empty: { padding: '16px', textAlign: 'center', color: 'var(--text3)', fontSize: 11 },
  saveRow: { padding: '6px 12px', display: 'flex', gap: 6, borderTop: '1px solid var(--border)', flexShrink: 0 },
  nameInput: { flex: 1, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 4, padding: '4px 7px', color: 'var(--text)', fontSize: 12, outline: 'none', fontFamily: 'var(--sans)' },
};

function stepLabel(step) {
  if (step.action === 'goto')   return step.url ?? '';
  if (step.action === 'click')  return `${step.selector}${step.text ? ` — "${step.text}"` : ''}`;
  if (step.action === 'fill')   return `${step.selector} = "${step.value}"`;
  if (step.action === 'scroll') return `y=${step.y}`;
  if (step.action === 'wait')   return `${step.ms}ms`;
  return JSON.stringify(step);
}

function fmt(ts) {
  return new Date(ts).toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function StepRecorder({ steps, sessionId, activeSession, onClear, onDelete }) {
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSavedState] = useState(false);

  async function handleSave() {
    if (!sessionId || saving || !steps.length) return;
    setSaving(true);
    const name = saveName.trim() || sessionId;
    // Strip internal sessionId field before saving
    const cleanSteps = steps.map(({ sessionId: _sid, ...rest }) => rest);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/save-steps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, url: activeSession?.url, steps: cleanSteps }),
      });
      const data = await res.json();
      if (res.ok) {
        setSavedState(true);
        setSaveName('');
        setTimeout(() => setSavedState(false), 3000);
      } else {
        console.error('Save steps failed:', data.error);
      }
    } catch (err) {
      console.error('Save steps error:', err.message);
    } finally {
      setSaving(false);
    }
  }

  const isRecording = activeSession?.status === 'active';

  return (
    <div style={s.root}>
      <div style={s.header}>
        {isRecording && <span style={s.recDot} />}
        <span style={s.title}>Step Recorder</span>
        <span style={s.count}>{steps.length} step{steps.length !== 1 ? 's' : ''}</span>
        {steps.length > 0 && (
          <button style={s.clearBtn} onClick={onClear}>Clear</button>
        )}
      </div>

      <div style={s.list}>
        {steps.length === 0
          ? <div style={s.empty}>{isRecording ? 'Interact with the browser — steps appear here in real time' : 'No steps recorded'}</div>
          : steps.map((step, i) => (
            <div key={i} style={s.row}>
              <span style={s.badge(step.action)}>{(ACTION_STYLE[step.action]?.label ?? step.action).toUpperCase()}</span>
              <span style={s.label} title={stepLabel(step)}>{stepLabel(step)}</span>
              <span style={s.ts}>{fmt(step.ts)}</span>
              <button style={s.delBtn} onClick={() => onDelete(i)} title="Remove step">✕</button>
            </div>
          ))
        }
      </div>

      {steps.length > 0 && (
        <div style={s.saveRow}>
          <input
            style={s.nameInput}
            placeholder={`Save as… (default: ${sessionId ?? 'session-name'})`}
            value={saveName}
            onChange={e => setSaveName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSave()}
          />
          <button style={s.saveBtn(saving)} onClick={handleSave} disabled={saving}>
            {saved ? '✓ Saved!' : saving ? 'Saving…' : 'Save steps'}
          </button>
        </div>
      )}
    </div>
  );
}
