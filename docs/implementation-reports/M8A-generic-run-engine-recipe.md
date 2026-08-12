# M8A — Generic Run Engine and legacy recipe

## Scope

This milestone adds workflow-agnostic WorkflowRun, StepRun, and CapabilityRun state machines, append-only transition evidence, immutable terminal checkpoints, and the exact current eight-phase bootstrap recipe as `qwatch.workflow.legacy-bootstrap@1`. Leasing, retries, cancellation propagation, workers, and live projections remain M8B.

## Implementation

- Added migration 009 with typed workflow/step/capability run tables, scope/World/object references, input/output bindings, attempts, timestamps, status checks, indexes, and append-only `run_transitions`.
- Added database transition enforcement that freezes identity and pins, allows only declared edges, rejects terminal resurrection, prevents deletion of all run records, and prevents update/delete of transition evidence.
- Added `PostgresRunEngine` creation and transition methods. They validate versioned workflow/capability catalog references and every object reference, require terminal output/error objects, preserve start/completion timestamps, create immutable transition payloads, append ordered Core events, and link transition rows to both.
- Added explicit workflow, step, and capability transition maps as a pure invariant boundary used before database mutation.
- Added the canonical eight-phase definition in `shared/legacy-workflow.mjs`, including ordinal/dependency chain, versioned phase capability, logical inputs/outputs, compatibility concurrency/size limits, four deterministic skip gates, failure/promotion policies, and required immutable checkpoint outputs.
- Changed DAO orchestrator to import the canonical phase list, eliminating a second independently editable phase order while leaving its execution authority unchanged until M8B.
- Published immutable workflow, all eight versioned `qwatch.phase.*@1` capability records, and `kernel.run-engine@1`; bound the workflow and generic engine into successor `qwatch.world.run-engine@1` and activated it with pointer compare-and-swap. The workflow itself pins its phase capability versions.
- Added `docs/run-engine-operations.md` for state, checkpoint, verification, and rollback rules.

## Test evidence

Focused host Core suite: 32 total; 30 passed, 0 failed, two environment-gated PostgreSQL tests skipped. M8A tests enumerate every allowed transition, reject undeclared jumps and terminal resurrection, compare the DAO phase list to the canonical eight-step recipe, validate all four skip gates and every checkpoint, and prove idempotent workflow/catalog/World publication.

Fresh PostgreSQL gate applied migrations 001–009 to an empty database and passed both:

- the retained preservation/import/projection/AgentRun/ToolRun/Fabric registry integration suite; and
- a complete generic run exercise with a pinned WorkflowRun, StepRun, and CapabilityRun.

The run exercise produced ten transition rows and ten ordered Core run events across creation and terminal completion. It verified output bindings/object IDs, then proved that API-level and direct-SQL attempts to reopen completed workflow/step records or delete transition evidence fail.

Full retained baseline:

~~~text
npm run test:baseline
~~~

Result: React build passed; migration/replay 14 passed; Core 30 passed with two PostgreSQL-gated tests skipped (both passed separately on the fresh database); Agent API 46 passed; DAO orchestrator 38 passed; repository runner 6 passed; Fabric Gateway 11 passed; resolved Compose isolation and Compose validation passed.

Live evidence:

- Migration 009 applied to the local Core database.
- `workflow/qwatch.workflow.legacy-bootstrap@1` and `capability/kernel.run-engine@1` exist as immutable catalog records.
- Public readiness returned HTTP 200 on active `qwatch.world.run-engine@1` with healthy mirror and Agent Broker.
- Existing Fabric repository runner and compatibility HTTP behavior remained ready and unchanged.

## Known limitations

- DAO orchestrator remains the execution/scheduling authority for the eight phases in M8A. The canonical order is shared and the native run engine is ready, but dual/native scheduling, leases, stale recovery, fencing, retry attempts, cancellation propagation, and `daoRuns`/`runPhases` projections are intentionally M8B.
- State update, Core event append, and transition-ledger insert are ordered operations rather than one PostgreSQL transaction in this bootstrap implementation. M8B's leasing/publication fencing must close crash windows with reconciliation before native scheduling authority is activated.
- Generic StepRun `skipped` permits an empty output list, while the legacy workflow contract requires an empty/reason output object. M8B's workflow executor enforces the workflow-specific checkpoint requirement.
- The current active World exposes the same tool catalog as M7; M8A adds workflow/run bindings, not new model-facing tools.

## Rollback

Atomically reactivate `qwatch.world.repository-runner@1` and restore the M7 World Router image. Keep migration 009 tables, run transition events/objects, workflow catalog record, and M8A World immutable. Because M8A does not replace the legacy DAO scheduler, no running compatibility analysis needs conversion to roll back.
