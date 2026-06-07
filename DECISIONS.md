# Decisions

## ADR-001: TypeScript + Vitest + SDD
**Date:** 2026-06-07
**Status:** Accepted
**Context:** Need a typed language with fast test runner and spec-driven workflow.
**Decision:** TypeScript with vitest (threads pool) and spec-driven TDD.
**Rationale:** Type safety catches errors early, vitest is fast, SDD ensures specs before code.
**Consequences:** All features need specs. Tests run in threads (never forks).

## ADR-002: Architecture — Adapter Pattern
**Date:** 2026-06-07
**Status:** Accepted
**Context:** User wants a "generic solution" — not locked to one mail server.
**Decision:** Adapter pattern for mail sources and output channels.
**Rationale:** Makes it trivial to swap Stalwart for IMAP, Gmail API, etc.
**Consequences:** Slightly more abstraction upfront, but pays off for portability.

## ADR-003: IMAP Polling as Primary Input
**Date:** 2026-06-07
**Status:** Accepted
**Context:** Stalwart on VPS is a pull aggregator (fetches from Gmail, Outlook, QQ, 139). No inbound SMTP, so MTA Hooks are not applicable. The `openclaw` account aggregates all fetched emails.
**Decision:** IMAP polling/IDLE to Stalwart's openclaw account (port 11143, TLS). JMAP for secondary/reprocessing.
**Rationale:** Simple, works with existing setup. Single IMAP connection covers all 8 external accounts.
**Consequences:** Polling latency (mitigated by IDLE for instant notification). Runs on Mac Mini, connects to VPS.

## ADR-004: DeepSeek V4 Pro for LLM Classification
**Date:** 2026-06-07
**Status:** Accepted
**Context:** Need high-quality email understanding for urgency detection and summarization.
**Decision:** DeepSeek V4 Pro as default LLM (via `DEEPSEEK_API_KEY` in pass). OpenRouter as fallback.
**Rationale:** 17x cheaper than Claude ($0.87/M vs $15/M), strong email comprehension, OpenAI-compatible API.
**Consequences:** Cloud dependency. Mitigated by batching and rule-based pre-filtering.

## ADR-005: Telegram Bot as Primary Interaction
**Date:** 2026-06-07
**Status:** Accepted
**Context:** Need rich mobile+desktop interaction for alerts and daily digests.
**Decision:** Telegram bot for interactive use. CLI for power-user/debug. ntfy for simple push alerts.
**Rationale:** Rich interaction (inline keyboards, push), zero auth to build, mobile-first.
**Consequences:** Depends on Telegram. CLI provides offline fallback.

## ADR-006: SQLite for State
**Date:** 2026-06-07
**Status:** Accepted
**Context:** Single-user email management system, needs persistent state.
**Decision:** SQLite via better-sqlite3.
**Rationale:** Zero-config, portable, single file, fast enough for single-user workloads.
**Consequences:** No concurrent multi-process writes, but not needed.
