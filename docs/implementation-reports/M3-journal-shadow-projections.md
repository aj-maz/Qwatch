# M3 — Journal-first shadow publication

Status: complete

Completed: 2026-08-12

## Scope

This milestone adds generic journal-first shadow publication and exact Convex-shaped projection replay. The Agent API snapshots representative conversation/message, DAO/run, dashboard, feedback, learning, and control mutations after their legacy commit; the orchestrator snapshots background run and graph updates. Core stores the event/object mutation lineage before updating a rebuildable projection and compares every materialization. Legacy Convex remains the canonical writer and reader.

## Implementation

- Added migration 004 for immutable shadow mutations, mutable/rebuildable projection records with stable order, and immutable comparison results.
- Added an authenticated shadow-mutation ingress that validates the 22-table contract, exact `_id` / `_creationTime`, operation shape, and RPC secret exclusion.
- Each accepted upsert publishes canonical JSON as a Core object, appends a World-pinned event, records the immutable mutation, updates the materialized projection, and persists a `mutation-echo` comparison. Deletes append an event/tombstone and compare projected absence.
- Same mutation IDs are idempotent only when table, ID, operation, document hash, and correlation match; conflicting reuse is rejected. A retry also repairs a missing derived projection/comparison after a partial failure.
- Projection positions preserve imported/export order. New records receive a concurrency-safe journal-derived position; replay never silently sorts the initial export.
- Added pure replay and comparison across all 22 tables with explicit missing, unexpected, value/shape, and ordering differences.
- Added PostgreSQL replay/materialization helpers and a one-shot two-export comparator that records its result and fails with exit code 2 on drift.
- Added Agent API publication adapters that query exact post-mutation Convex documents for conversations/messages, DAO/run aggregates, dashboards, feedback, input/proposal/learning state, and run controls.
- Added orchestrator publication for background run/source-pin/graph state transitions. Service-side publication is bounded to two seconds and logs failure without changing legacy endpoint responses.
- RPC provider/staging documents are sanitized before leaving their legacy service: endpoint and staging secret-reference fields are never accepted into the shadow projection.

## Test evidence

Primary gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite build: passed.
- Migration/replay baseline: 14 passed, 0 failed.
- Core plane: 11 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run.
- Agent API: 34 passed, 0 failed.
- DAO orchestrator: 38 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

Fresh PostgreSQL gate: 1 passed, 0 failed after applying migrations 001–004. It proved event-before-projection lineage, idempotent retry, conflicting mutation rejection, replay from an initial 22-table dataset, materialized projection reconstruction, and a persisted zero-difference comparison.

Live evidence:

- Applied migration 004 while retaining all earlier Core records.
- Confirmed the initial live shadow-mutation count was zero and router readiness remained healthy.
- Recreated Agent API, orchestrator, and router with shadow configuration.
- Submitted authenticated `POST /conversations` compatibility requests before and after the final router deployment, using correlations `m3-live-conversation-fixture` and `m3-live-comparison-fixture`.
- Both legacy responses remained HTTP 201 with only `conversationId`.
- Core recorded the same IDs and correlations as `legacy.conversations.upserted`; the materialized documents retained the legacy title `New thread`.
- The final request also produced a persisted `mutation-echo` comparison with `match=true` and zero differences.

## Known limitations

- Service publication occurs immediately after the legacy transaction because Convex remains canonical in Stage 3. A process crash in that narrow gap requires a replay snapshot or later scope snapshot; the legacy response and data are not rolled back.
- The Agent API mirrors post-mutation aggregates for its public writer routes. Snapshot reads and publication are deliberately best-effort so a shadow outage cannot change a committed legacy response. A few low-level mutation side effects are observed through the next aggregate snapshot rather than a dedicated mutation call, but the two-export replay comparison detects any missing document.
- Online `mutation-echo` compares submitted versus materialized Core shape. The full legacy-vs-Core comparison requires a current consistent logical export and the documented replay command.
- Compatibility reads still come from Convex. The projection becomes the compatibility read source only after later broker/tool/workflow milestones preserve their contracts.

## Rollback

Remove or disable `CORE_SHADOW_URL` for producers, or route directly to the Agent API. Legacy Convex is still canonical and requires no data restore. Keep immutable shadow events/objects/comparisons; clear or rebuild only the derived `shadow_projection_records` table through the replay command when diagnosing drift.
