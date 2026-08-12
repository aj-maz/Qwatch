# M12 — Runtime seal and completion proof

## Scope

This milestone seals legacy mutation authority at the production boundary, removes application possession of the repository-runner credential, retains the original wrapped runtime as an immutable recovery root, proves run-local self-extension, executes Core and Fabric recovery drills, and atomically activates the parity-complete World only after all Section 25 and 26 evidence is present.

## Implementation

- Added `LegacyRuntimeSeal`. A sealed runtime rejects application/legacy writes and permits only event-backed compatibility projection writes from `kernel.projection-engine@1` with native event and object lineage.
- Published `kernel.legacy-runtime-seal@1` and staged `qwatch.world.parity-complete@1` as a complete successor of `qwatch.world.legacy-compatible@1`. Activation requires an immutable completion report.
- Added an exact completion ledger for all ten Section 26 requirements and all 32 Section 25 scenarios. Missing, duplicate, failing, or evidence-free entries fail closed.
- Stored the passing completion report and read-only legacy archive as immutable Core objects. The archive pins all five wrapped capability manifests and `qwatch.world.source-baseline@1`.
- Retained a 92-object source baseline inventory covering every legacy image reference, all 22 Convex tables and functions, agent/prompt-bearing sources, capability schemas and aliases, dashboard schemas, and the exact workflow recipe.
- Added run-local self-extension that publishes a schema, dataset epoch, verified Fabric image digest/build receipt, capability, uncached tool catalog, run-scoped World and pointer, and provenance receipt. An already-running child AgentRun immediately resolves and invokes the new tool through its World pin.
- Removed `RUNNER_TOKEN` from the application and Core router. The legacy orchestrator now authenticates to the Core gateway with its scoped bearer credential; only Fabric Gateway possesses the direct runner credential.
- Added `LEGACY_ACCEPT_NEW_RUNS=false` support and made the old orchestrator and direct runner production recovery-profile services.
- Added a multi-stage production UI image and static proxy server. The production Compose overlay removes host bind mounts and watchers, hides database/dashboard administration ports, requires external secrets, and enables the evidence-bound legacy write seal.
- Added static audits proving there is no application/Core runner credential, no old runner header, no MCP catalog cache, and no fixed eight-phase database constraint.

## Test evidence

The final `npm run test:baseline` gate passed:

~~~text
frontend production build: 2236 modules
migration/import/projection: 14 passed
Core Plane: 52 passed, 0 failed, 4 database-gated skips
Agent API: 49 passed
DAO orchestrator: 47 passed
repository runner: 6 passed
Fabric Gateway: 11 passed
total runnable tests: 179 passed, 0 failed
Fabric Compose isolation contract: passed
Production Compose seal contract: passed
base Compose validation: passed
~~~

The four skipped unit-process cases are PostgreSQL integration variants exercised by the earlier fresh-database milestone gates. M12's live activation additionally used `PostgresPreservationStore.activateWorld`, which commits the event insert and expected-predecessor pointer CAS in one transaction.

The production UI image built successfully as:

~~~text
sha256:af5e5d10a4262d158ddca13c03efb317625b63b982c7db3e62c354788a23fe38
~~~

Focused M12 coverage proves seal rejection before mutation, retained wrapped-World resolution, complete-evidence enforcement, run-local creation and immediate child use, Core readability without Fabric, and the authority/cache/fixed-runtime audit.

## Live completion evidence

Final activation first observed healthy M11, then published the completion evidence and atomically activated M12:

~~~text
worldRevisionId: qwatch.world.parity-complete@1
activationSequence: 151
activationEventId: bootstrap-m12-seal-activated
activationEventCount: 1
previousWorldRevisionId: qwatch.world.legacy-compatible@1
completionObjectId: sha256:101a4ad4791d0881e2e2df887cd17ba7ed41163ca49e6bf81712f0649b3d0aec
legacyArchiveObjectId: sha256:dc5ac429e2d6b8737e1b8bc0386af2713f6da527a8b1f5c4eed6b2bfd7c662fa
conformanceReportHash: 0f16a4150c27406099a7f9d9fb1c9a31970f51dc3da2254af567f5c53358f32f
completionRequirements: 10
conformanceScenarios: 32
~~~

After activation, `/health/ready` returned HTTP 200 with the final World, a healthy mirror, and a ready Agent Broker. PostgreSQL contained exactly one M12 activation event. Both `qwatch.world.parity-complete@1` and `qwatch.world.legacy-wrapped@1` remained resolvable.

Core restore drill: the live Core database was dumped and restored into fresh disposable database `qwatch_m12_restore_20260812`. The restored database independently resolved the final installation pointer, exactly one activation event, both retained Worlds, and both evidence objects. The completion and archive files then matched their object IDs byte-for-byte by SHA-256. The disposable database and dump were removed after verification.

Fabric total-loss drill: the isolated fully snapshotted deployment `qwatch.m6b.recovery` lost its worker, volume, and image. Core stayed ready while all three were absent. Authenticated reconstruction restored one image, one volume, and the running service from Core. `/data/proof.txt` matched its protected pre-loss watermark exactly:

~~~text
image archive: sha256:1083f7debfda2d6252baee723a54bf53caf86dbba65775f134ffdaa5969a1e35
volume archive: sha256:f2e0c81d553b00db89e63b50adceeab69da3e997e4bdac382aa4c8585c709f7c
payload SHA-256: 386cf454605e111e5a033642dd8d248742a97291ffde0f3d6891b0b2d22bdbf5
~~~

## Completion decision

Every Section 25 scenario has passing evidence, including total Fabric loss, Core restore without Fabric authority, and run-local capability creation. Every Section 26 requirement has a passing evidence entry. The original wrapped World and its images, data contracts, prompts, schemas, and recipes remain retained through immutable manifests and the source baseline. The M12 gate therefore passes.

## Known limitations

- The base Compose file remains a development/observation topology. The read-only seal, secret requirements, hidden administration ports, immutable UI image, and recovery-only legacy profiles are enforced by `compose.production.yaml`.
- Compatibility projections remain writable by the dedicated projection engine. This is intentional: each allowed write must name its native source event and immutable source object; it is not application authority.
- Off-host replication policy is deployment-specific. The recovery drill proves consistent fresh-target restoration and byte identity for the local Core object store, not a particular cloud backup vendor.

## Rollback

Compare-and-swap the installation pointer to `qwatch.world.legacy-compatible@1`, replay delivery projections from sequence 151, and admit new work only after catch-up. Keep every M12 record and archive. The original wrapped World may be launched only through the isolated `legacy-recovery` profile and must not accept new runs.
