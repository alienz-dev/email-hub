# email-hub — Architecture Decision Records

## ADR-001: TypeScript + Vitest + SDD
**Date:** 2026-06-07
**Status:** Accepted
**Context:** Need a typed language with fast test runner and spec-driven workflow.
**Decision:** TypeScript with vitest (threads pool) and spec-driven TDD.
**Rationale:** Type safety catches errors early, vitest is fast, SDD ensures specs before code.
**Consequences:** All features need specs. Tests run in threads (never forks).
