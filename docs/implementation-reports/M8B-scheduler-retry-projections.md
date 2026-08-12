# M8B — Scheduler, retry, cancellation, and projections

## Scope

This milestone adds a generic scheduler boundary over native WorkflowRun/StepRun records: bounded claims, stale-first recovery, lease heartbeats, publication fencing, deterministic retry/checkpoint reuse, propagated cancellation, immutable artifact registration, and rebuildable `daoRuns`/`runPhases` compatibility projections.

## Implementation

- Added migrations 010–011 for per-attempt publication tokens, publish timestamps, checkpoint reuse lineage, RunAttempt records, immutable artifact registrations, compatibility run/phase projections, and upgrade-safe nonterminal heartbeat updates. Terminal records remain sealed and identity/pinning checks remain active.
- Added a deterministic `WorkflowSchedulerModel` that runs the exact eight-phase recipe, enforces bounded concurrency, recovers expired work before new work, issues new attempt/token pairs, fences late publication, validates checkpoints, reuses valid terminal checkpoints, rebuilds corrupt checkpoints, and propagates cancellation intent.
- Added `PostgresScheduler` transactional `FOR UPDATE SKIP LOCKED` claims, stale-attempt sealing with immutable error objects, exact owner/token/deadline heartbeats, single-statement fenced publication, and journaled cancellation through the Run Engine before HTTP/Agent/Fabric propagation.
- Added immutable artifact registration with Core metadata/hash verification and conflict detection.
- Added deterministic legacy-shaped projection functions and atomic single-client replacement of `compat_dao_runs` and `compat_run_phases`, pinned to the highest source event sequence.
- Published `kernel.scheduler@1` and `qwatch.projection.legacy-run-state@1`; activated immutable successor `qwatch.world.scheduler@1` by installation-pointer compare-and-swap.
- Updated the operator runbook with leasing, fencing, retry, cancellation, projection rebuild, verification, and pointer rollback rules.

## Test evidence

The scheduler fixture kills the worker at every one of the eight phase boundaries and proves stale-first resumption with a new attempt/token and exactly one accepted publication. It also proves valid completed/skipped checkpoint reuse, corrupt checkpoint rebuild, exact-token heartbeat ownership, one-run bounded backpressure, late-worker rejection, and cancellation propagation to HTTP, Agent, and Fabric domains.

Fresh PostgreSQL databases applied migrations 001–011 and passed independently:

- scheduler stale recovery, heartbeat ownership, late publication fencing, journaled cancellation, and callback propagation;
- Run Engine transitions, immutable artifact conflict rejection, and atomic `daoRuns`/`runPhases` rebuild; and
- the retained preservation/import/projection/AgentRun/ToolRun/Fabric registry integration suite.

An initial fresh-database gate exposed that migration 009 rejected the same-state `running → running` update used by heartbeats. Migrations 010/011 now allow same-state updates only for nonterminal rows while preserving all identity checks and terminal sealing. The corrected scheduler and run-engine gates passed. A parallel preservation-store run encountered its pre-existing concurrent object-deduplication test race; an immediate serial rerun on a separate clean database passed. All temporary test databases were removed afterward.

Full retained baseline:

~~~text
npm run test:baseline
~~~

Result: React build passed; migration/replay 14 passed; Core 35 passed with three PostgreSQL-gated tests skipped (all passed separately on fresh databases); Agent API 46 passed; DAO orchestrator 38 passed; repository runner 6 passed; Fabric Gateway 11 passed; Fabric isolation and Compose validation passed.

Live evidence:

- Active Core applied `010_scheduler_projections` and upgrade-safe `011_nonterminal_lease_heartbeats`.
- Public readiness returned HTTP 200 with active `qwatch.world.scheduler@1`, healthy mirror, and ready Agent Broker.
- Existing compatibility, runner, and Fabric boundaries remained available through the successor World.

## Known limitations

- This milestone provides the generic scheduling and projection authority plus its World binding; the legacy HTTP route remains available as the explicit rollback adapter until M10 completes the unchanged-client cutover.
- Run Engine transition state, event, and transition-ledger writes remain ordered reconciliation operations rather than one database transaction. Publication itself is atomically fenced; M11 shadow replay must exercise crash windows and retain reconciliation evidence before final activation.
- The retained preservation-store suite has a concurrent same-byte insert race when multiple import applications target one fresh database simultaneously. Production `putObject` calls are content addressed and idempotent in ordinary serial use; this race should be removed before M11 fault-matrix certification.

## Rollback

Compare-and-swap the installation pointer from `qwatch.world.scheduler@1` to `qwatch.world.run-engine@1` and deploy the M8A World Router image. Keep migrations 010–011, scheduler catalog records, the M8B World, run attempts, artifacts, and journal evidence immutable. Compatibility projections are disposable and can be rebuilt after rollback.
