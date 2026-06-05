const SEVERITY_STYLE = {
  error: { bg: 'rgba(248,81,73,.12)', border: 'rgba(248,81,73,.3)', badge: { background: 'rgba(248,81,73,.2)', color: 'var(--red)' } },
  warn:  { bg: 'rgba(210,153,34,.10)', border: 'rgba(210,153,34,.3)', badge: { background: 'rgba(210,153,34,.2)', color: 'var(--amber)' } },
  info:  { bg: 'rgba(56,139,253,.10)', border: 'rgba(56,139,253,.3)', badge: { background: 'rgba(56,139,253,.2)', color: 'var(--blue)' } },
};

export default function FindingsList({ findings }) {
  if (!findings) return null;

  if (findings.length === 0) {
    return (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(63,185,80,.1)', border: '1px solid rgba(63,185,80,.3)', borderRadius: 6 }}>
        <span style={{ fontSize: 16 }}>✓</span>
        <span style={{ color: 'var(--green)', fontSize: 12, fontWeight: 600 }}>No issues found</span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {findings.map((f, i) => {
        const st = SEVERITY_STYLE[f.severity] ?? SEVERITY_STYLE.info;
        return (
          <div key={i} style={{ background: st.bg, border: `1px solid ${st.border}`, borderRadius: 6, padding: '9px 11px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 5 }}>
              <span style={{ ...st.badge, borderRadius: 3, padding: '1px 6px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase' }}>{f.severity}</span>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>{f.check}</span>
            </div>
            <p style={{ fontSize: 11, color: 'var(--text2)', marginBottom: 5, lineHeight: 1.5 }}>{f.detail}</p>
            <div style={{ display: 'flex', gap: 5 }}>
              <span style={{ fontSize: 10, color: 'var(--text3)', flexShrink: 0 }}>Fix:</span>
              <span style={{ fontSize: 11, color: 'var(--text)', lineHeight: 1.5 }}>{f.fix}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
