# Generic Run Engine operations

M8A introduces authoritative WorkflowRun, StepRun, and CapabilityRun records without moving scheduling authority yet. `qwatch.world.run-engine@1` binds `kernel.run-engine@1` and immutable workflow `qwatch.workflow.legacy-bootstrap@1`; M8B adds leases, workers, retries, cancellation propagation, and compatibility projections.

## State model

WorkflowRun states are queued, waiting_dependency, running, waiting_agent, waiting_input, completed, partial, failed, and cancelled. StepRun states are pending, ready, running, completed, skipped, failed, and cancelled. CapabilityRun states are queued, running, completed, failed, and cancelled.

Every accepted transition writes:

- the current state on the typed run row;
- an immutable transition payload object;
- an ordered Core event pinned to the WorkflowRun's World and scope; and
- an append-only `run_transitions` row linked to that event and payload.

Identity, World, workflow/capability version, input objects/hash, attempt, and creation timestamp cannot change. Completed, skipped, partial, failed, and cancelled records are terminal. A completed StepRun requires at least one verified immutable output object; a failed StepRun or CapabilityRun requires a verified error object; a completed CapabilityRun requires a verified result object. Retry creates a later attempt in M8B rather than reopening a terminal row.

## Legacy workflow contract

The canonical recipe is in `shared/legacy-workflow.mjs`; DAO orchestrator imports its phase list rather than maintaining a second order. It contains exactly:

~~~text
intake → graph → extraction → resolution → matching → facts → interpretation → assembly
~~~

Each step declares versioned capability, dependencies, typed logical inputs/outputs, compatibility limits, skip rule, failure policy where applicable, and immutable checkpoint requirements. Intake, graph, extraction, and assembly always run. Resolution, matching, facts, and interpretation have explicit skip gates and must still publish their declared empty/reason object before reaching terminal `skipped`.

## Verification and rollback

Run the host state/recipe suite with `npm --prefix core-plane test`. The PostgreSQL integration gate requires a fresh database and `CORE_TEST_DATABASE_URL`; it applies migrations 001–009, executes all three state machines, compares event/transition counts, and attacks terminal rows and the transition ledger directly.

Rollback by reactivating `qwatch.world.repository-runner@1` and restoring the prior World Router image. Do not delete migration 009 tables, transition objects/events, or workflow catalog records. M8A adds authoritative records but does not yet replace the current DAO scheduler, so compatibility execution continues unchanged during rollback.
