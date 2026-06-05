# HAR QA Tool
Analytics QA platform for GA4/GTM validation.
## Architecture
- packages/collector  — Playwright HAR capture + dataLayer intercept, streams via WebSocket
- packages/server     — Express + WebSocket, port 3001 ingest / 3000 UI serve
- packages/analyzer   — Anthropic SDK, structured QA findings
- packages/ui         — React + Vite dashboard
## Key conventions
- HAR output: ./output/ directory
- WebSocket message: { type, sessionId, payload, ts }
- Analyzer findings: { severity: 'error|warn|info', check, detail, fix }[]
- GA4 regex: /google-analytics|googletagmanager|analytics\.google/
## Status
All 7 steps complete — production ready
