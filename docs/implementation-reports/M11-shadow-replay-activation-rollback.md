# M11 — Shadow replay, activation, and rollback

## Scope

This milestone establishes executable Legacy-versus-candidate comparison, immutable signed conformance evidence, complete candidate staging, activation at source event sequence `E`, exactly-once atomic pointer cutover, existing-run pinning/drain, and pointer-only rollback.

## Implementation

- Added canonical replay comparison with exact byte-hash equality for pinned deterministic outputs and structural/evidence validity for model outputs.
- Added the 13 Section 25.3 deterministic lanes: repository pins, profile fields, address candidates, gates, RPC provenance, proxy resolution, bytecode classification, fact/graph keys, manifest integrity, diff kinds, monitoring, dashboard validation, and feedback-to-learning mapping.
- Added model validation for unchanged schema and gates, resolvable IDs/evidence, confidence/basis bounds, supported observed facts, and non-decreasing uncertainty.
- Added an exhaustive 32-scenario evidence ledger. Missing, duplicate, unknown, empty, or failing evidence prevents signing.
- Added Ed25519 signing and verification over canonical report bytes, including tamper rejection and immutable Core storage.
- Added failure/cancellation/restart/recovery evidence requirements and candidate readiness checks for manifests, images, resources, datasets, tool schemas, health, and lineage.
- Published staged `kernel.world-activation@1` and complete successor `qwatch.world.legacy-compatible@1` without changing the active pointer during startup.
- Added immutable run pins, no-silent-rebase enforcement, M10 drain state, candidate routing for new runs, and explicit catch-up-from-`E` rollback metadata.
- Added a PostgreSQL atomic activation primitive: scope advisory lock, expected-pointer CAS, activation event insert, and pointer update share one transaction.
- Added protected commands for explicit live activation and a non-destructive rollback/restore rehearsal.

## Test evidence

Focused M11 suite passed 5/5:

- deterministic equality and deliberate mismatch rejection;
- model wording variance with schema/lineage/gate/uncertainty checks;
- all-32 evidence completeness and signed-envelope tamper rejection;
- staged-only candidate publication;
- incomplete readiness/stale projection/unsigned evidence rejection;
- concurrent double activation with one success and one rejection;
- existing WorkflowRun/AgentRun pins retained while new work routes to M11;
- exactly one activation event carrying `E`;
- pointer-only rollback with no data or event deletion.

The complete Core suite passed 47 runnable tests with zero failures and four PostgreSQL-gated skips. Those four tests were then run sequentially on dedicated database `qwatch_m11_atomic_20260812`: preservation, transaction activation, Run Engine, and scheduler produced 4/4 passes. The activation test forced a wrong predecessor and proved the transaction left both event count and pointer unchanged, then committed both together on the valid predecessor. The temporary database was dropped afterward.

Live evidence:

~~~text
activationSequence: 139
conformanceObjectId: sha256:fbc4351c87a0ff5c283cc7c5f3fe592e19b4abd324b4c3bd4cb731ccfe87cbb6
activationEventId: m11-activate-qwatch.world.legacy-compatible-1
pinned nonterminal runs at cutover: 0
activation events for candidate: 1
~~~

After activation, `/health/ready` returned HTTP 200 with active `qwatch.world.legacy-compatible@1`, healthy mirror, and ready Agent Broker. The live rollback rehearsal switched to M10 and restored M11, declared catch-up from 139, added zero events, and ran no migration.

The final `npm run test:baseline` commit gate covers the production frontend build, data/import/projection baseline, Core, Agent API, DAO orchestrator, repository runner, Fabric Gateway, Fabric isolation, and Compose validation.

## Known limitations

- The local live dataset had no nonterminal run at activation, so pin discovery returned zero. Dedicated tests pin both WorkflowRun- and AgentRun-shaped identifiers to M10, reject rebase, and carry them in activation/drain evidence; the production command queries both durable tables.
- Model conformance is a frozen fixture lane, not a paid live-model double invocation. Existing model-backed tests and frozen prompt/profile behavior are retained; nondeterministic outputs are intentionally judged by schema and evidence validity.
- Drain orchestration exposes the required no-new-work and pinned-run set but does not forcibly stop old services. M12 seals legacy services after completion and observation gates.

## Rollback

Compare-and-swap the installation pointer to `qwatch.world.m10.03-unchanged-react@1`, replay its delivery projection from activation sequence 139 (or the recorded `E` in another environment), and resume traffic only after catch-up. Do not reverse migrations or delete candidate events, reports, objects, images, projections, or World records. Existing runs continue with their immutable starting World.
