# Generic Run Engine operations

M8B adds the generic scheduler boundary to the authoritative WorkflowRun, StepRun, and CapabilityRun records. Active `qwatch.world.scheduler@1` binds `kernel.scheduler@1`, `kernel.run-engine@1`, immutable workflow `qwatch.workflow.legacy-bootstrap@1`, and rebuildable projection `qwatch.projection.legacy-run-state@1`.

## State model

WorkflowRun states are queued, waiting_dependency, running, waiting_agent, waiting_input, completed, partial, failed, and cancelled. StepRun states are pending, ready, running, completed, skipped, failed, and cancelled. CapabilityRun states are queued, running, completed, failed, and cancelled.

Every accepted transition writes:

- the current state on the typed run row;
- an immutable transition payload object;
- an ordered Core event pinned to the WorkflowRun's World and scope; and
- an append-only `run_transitions` row linked to that event and payload.

Identity, World, workflow/capability version, input objects/hash, attempt, and creation timestamp cannot change. Completed, skipped, partial, failed, and cancelled records are terminal. A completed StepRun requires at least one verified immutable output object; a failed StepRun or CapabilityRun requires a verified error object; a completed CapabilityRun requires a verified result object. Retry creates a later attempt rather than reopening a terminal row.

## Scheduler and publication fencing

The compatibility policy allows one through eight concurrent runs and defaults to four. Claims prioritize expired running work before new ready work. A claim records worker ownership, a 60-second default lease, and an opaque per-attempt publication token. Workers heartbeat every 20 seconds in production; a heartbeat is accepted only for the exact live owner/token and only before lease expiration.

Expired work is sealed as failed with an immutable `lease_expired` error object, then recreated as a new StepRun attempt. The old worker is fenced immediately: completion requires the exact StepRun, owner, token, and live lease in one conditional update. A late or unowned publication cannot update current bindings. Completed and skipped checkpoints require verified Core object IDs.

## Retry and cancellation

Retry retains the WorkflowRun identity and creates a later attempt. A completed or skipped checkpoint is reused only when its output validates; a missing or corrupt checkpoint creates new ready work. The scheduler never silently retries a terminal main phase indefinitely.

Cancellation transitions every pending/ready/running StepRun and queued/running CapabilityRun through the journaled Run Engine path, then cancels the WorkflowRun. It also propagates abort/interrupt/removal callbacks to active HTTP work, AgentRuns, and scoped Fabric processes. Repeated cancellation of a terminal run is idempotent.

## Artifacts and compatibility projections

`registered_artifacts` freezes the WorkflowRun, StepRun, artifact kind, Core object ID, hash, media type, and size. Registration verifies object metadata before inserting and rejects conflicting reuse of an artifact ID.

`PostgresRunProjectionStore.rebuild()` replaces `compat_dao_runs` and `compat_run_phases` atomically from native run records. Each projected row records the source Core event sequence and projection timestamp. These tables are derived compatibility views, not scheduling authority, and can be deleted/rebuilt without changing native runs or immutable artifacts.

## Legacy workflow contract

The canonical recipe is in `shared/legacy-workflow.mjs`; DAO orchestrator imports its phase list rather than maintaining a second order. It contains exactly:

~~~text
intake → graph → extraction → resolution → matching → facts → interpretation → assembly
~~~

Each step declares versioned capability, dependencies, typed logical inputs/outputs, compatibility limits, skip rule, failure policy where applicable, and immutable checkpoint requirements. Intake, graph, extraction, and assembly always run. Resolution, matching, facts, and interpretation have explicit skip gates and must still publish their declared empty/reason object before reaching terminal `skipped`.

## Verification and rollback

Run the host state/recipe/scheduler suite with `npm --prefix core-plane test`. PostgreSQL gates require fresh databases and `CORE_TEST_DATABASE_URL`; they apply migrations 001–011 and exercise run invariants, stale-first recovery, heartbeat ownership, late-worker fencing, cancellation journaling, immutable artifact registration, and atomic projection rebuild.

Rollback by atomically reactivating `qwatch.world.run-engine@1` (or `qwatch.world.repository-runner@1` for the earlier boundary) and restoring the matching World Router image. Do not delete migrations 009–011 tables, transition events/objects, attempt records, registered artifacts, or catalog/World revisions. Compatibility projections may be rebuilt after rollback.
