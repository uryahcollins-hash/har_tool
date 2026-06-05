// In-process token usage accumulator.
// Exported singleton — import and call record() after each LLM call.
// The server reads getTotals() to broadcast via WebSocket.

const totals = { promptTokens: 0, completionTokens: 0, calls: 0 };
const listeners = new Set();

export function record({ prompt = 0, completion = 0, label = '' }) {
  totals.promptTokens    += prompt;
  totals.completionTokens += completion;
  totals.calls           += 1;
  const snap = snapshot();
  console.log(`[tokens] ${label} in=${prompt} out=${completion} | session total in=${snap.promptTokens} out=${snap.completionTokens} calls=${snap.calls}`);
  for (const fn of listeners) fn(snap);
}

export function snapshot() {
  return { ...totals };
}

export function reset() {
  totals.promptTokens    = 0;
  totals.completionTokens = 0;
  totals.calls           = 0;
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
