# M1B — Wrapped Legacy World and forwarding router

Status: complete

Completed: 2026-08-12

## Scope

This milestone puts an immutable World identity around the unchanged Qwatch runtime. It activates `qwatch.world.legacy-wrapped@1`, moves the public Agent API port behind a transparent World Router, mirrors required legacy activity into the Core journal, and runs the canonical M1A schema against a dedicated PostgreSQL service. It does not yet import legacy Convex records or dual-publish native domain events; those remain M2 and M3.

## Implementation

- Added the production PostgreSQL preservation adapter with:
  - transactional migration application;
  - content-addressed protected object bytes;
  - immutable object, catalog, World, and event records;
  - explicit JSONB serialization at the driver boundary;
  - advisory-lock serialization for active pointers and per-scope event sequences;
  - compare-and-swap World activation; and
  - conflict, corruption, scope, foreign-key, and trigger enforcement.
- Added an idempotent bootstrap that registers five coarse compatibility capabilities for the existing Compose services, creates `qwatch.world.legacy-wrapped@1`, activates it at installation scope, and records deterministic creation and activation events.
- Added a forwarding World Router that:
  - preserves upstream status, headers, JSON bodies, and NDJSON framing;
  - injects correlation and active-World headers;
  - stores request/response hashes, sizes, route metadata, status, and returned IDs without storing raw request or response bodies;
  - maps run, message, graph, dashboard, feedback, learning, repository, retry, reverify, cancel, and rebuild commands to Core event types; and
  - exposes independent liveness and readiness checks, with readiness failing after a mirror write failure.
- Added an authenticated, schema-bounded internal event ingress for asynchronous graph snapshot publication. Unexpected fields—including RPC endpoint fields—are rejected. The orchestrator reports successful graph publication through this ingress without making legacy graph completion depend on mirror availability.
- Added `core-postgres` and `world-router` to Compose, moved host port 4500 from `agent-api` to the router, pointed the frontend and orchestrator at the router, and protected Core PostgreSQL and object bytes in separate named volumes.
- Kept the frozen M0B bundle reproducible from its pinned commit by resolving committed Compose bytes over stdin, independent of the current worktree. Extended the M0C live-capture inventory and runbook to include both new Core volumes and their consistency/sensitivity requirements.

## Test evidence

Primary gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite build: passed.
- Migration baseline: 4 passed, 0 failed.
- Core plane: 10 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run.
- Agent API: 32 passed, 0 failed.
- DAO orchestrator: 37 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

Production-adapter gate, executed inside the Compose network against `core-postgres` and the protected `core-objects` volume:

~~~text
docker compose run --rm --no-deps \
  -e CORE_TEST_DATABASE_URL=postgresql://qwatch_core:qwatch-core-local-only@core-postgres:5432/qwatch_core \
  -e CORE_TEST_OBJECT_ROOT=/core-objects/integration-tests \
  world-router npm run test:postgres
~~~

Result: 1 passed, 0 failed. The test exercises migration application, immutable bytes and metadata conflicts, catalog conflicts, scoped World activation, failed compare-and-swap, concurrent per-scope event sequencing, and database update-trigger rejection.

## Live compatibility and lineage evidence

- Recreated the local services without deleting or replacing any application data volume.
- The public `/health` body before and after cutover compared byte-for-byte equal.
- A `/chat` fixture retained the same NDJSON event order and the same key shape for accepted, activity, and complete records.
- The Agent API now exposes only its container port; the World Router owns host port 4500.
- `/health/ready` reported `qwatch.world.legacy-wrapped@1` with a healthy mirror.
- PostgreSQL contained the active installation pointer and ordered `world.revision.created` / `world.revision.activated` bootstrap events.
- The chat fixture produced `conversation.message.received` with the active World ID and shared correlation ID.
- The protected object store contained no occurrence of the fixture's private RPC token; only request and response hashes were stored.
- Unauthenticated internal event publication returned 401. An authenticated graph fixture returned 201 and produced `graph.snapshot.published` at `run:run-m1b-fixture` under the active World.

## Known limitations

- Legacy HTTP mirroring is intentionally coarse. It records safe envelopes and returned references, not complete domain payloads. M2 imports immutable truth and M3 introduces journal-first native dual publication plus projection comparison.
- Only the installation World is active. DAO, case, and run overrides are introduced when native World resolution and successor activation are implemented.
- The orchestrator treats asynchronous graph mirroring as best effort to preserve legacy availability. A failure is logged by the producer, but cannot currently mark router readiness unhealthy if the request never reaches the router.
- The Compose database password and mirror token are local-development values, consistent with the existing local service tokens. Production secret/resource provisioning belongs to the later Fabric and resource-binding milestones.
- The router bounds mirrored request/response capture at 2 MiB. Larger classified responses are still forwarded but are not mirrored, and should be surfaced as an explicit omission event when native journal publication lands in M3.

## Rollback

Revert this milestone commit and recreate `agent-api`, `dao-orchestrator`, and `app` from the prior Compose file so host port 4500 returns directly to the Agent API. Do not delete `core-postgres-data` or `core-objects`; they are isolated from legacy execution and can remain as rollback evidence. No Convex record, analysis artifact, repository workspace, or Codex home is rewritten by this milestone.
