# M6B — Protected Fabric state and total-loss reconstruction

## Scope

This milestone moves reconstructable Fabric state out of the disposable daemon. Core now owns immutable deployment, image-archive, durable-volume, and snapshot records plus the protected bytes needed to rebuild a declared World after total Fabric resource loss.

## Implementation

- Added migration 008 with immutable `fabric_deployments`, `fabric_image_archives`, `fabric_volumes`, and `fabric_snapshots` registries, referential constraints, lookup indexes, and update/delete rejection triggers.
- Added canonical bounded `qwatch-fabric-deployment-v1` validation. A declaration must reference an existing immutable World; service images stay in the `qwatch-fabric/` namespace and each durable volume carries dataset identity, mount target, helper image, snapshot method, and optional source watermark.
- Added Core-owned declaration, inspection, capture, and reconstruction services behind authenticated internal World Router routes. The public/model tool catalog cannot request or read protected archives.
- Added authenticated private Fabric Gateway interfaces for image save/load, volume export/import, and exact stack reconciliation. Archive requests are capped at 128 MiB.
- Stored image and volume archives as verified content-addressed Core objects and journaled immutable `fabric.deployment.declared`, `fabric.snapshot.captured`, and `fabric.deployment.reconstructed` events.
- Made reconstruction fail closed when no image archive exists or any registered durable volume lacks a protected snapshot. It restores all protected images and latest volume snapshots before reconciling the pinned manifest and recording success.
- Used temporary restore/export helpers with no network, all capabilities dropped, `no-new-privileges`, and only the target named-volume mount. Docker archive extraction requires a writable disposable helper root; the restored workload remains read-only-root and otherwise retains all M6A constraints.
- Added recovery workflow and drill instructions to `docs/rootless-fabric-operations.md`.

## Test evidence

Focused host suites passed:

- Core Plane: 24 tests total; 23 passed, 0 failed, one environment-gated PostgreSQL test skipped.
- Fabric Gateway: 9 passed, 0 failed.

The recovery service tests prove protected image/volume bytes survive complete fake-daemon loss, reconstruct exactly, reject undeclared helpers and unbounded manifests, and refuse recovery without snapshots. HTTP tests prove every protected interface requires authentication and binary archives do not traverse the public compatibility surface. The Docker Engine regression test proves the restore helper keeps no network, no capabilities, `no-new-privileges`, and only one writable named-volume mount.

Fresh PostgreSQL gate:

~~~text
CORE_TEST_DATABASE_URL=postgresql://... node --test test/postgres-preservation-store.test.mjs
~~~

Result: migrations 001–008 applied to an empty database; the integration test passed. It exercised all four M6B registries, bundle resolution, and immutable delete rejection in addition to the retained preservation, import, projection, AgentRun, and ToolRun assertions.

Live total-loss drill:

- Declared deployment `qwatch.m6b.recovery` on `qwatch.world.fabric-foundry@1` with manifest hash `6274c59289bdfce566901f44d4d28c01ee180a42deff7bf5d58b842cc40a781e`.
- Captured image archive object `sha256:1083f7debfda2d6252baee723a54bf53caf86dbba65775f134ffdaa5969a1e35` (4,352,000 bytes) and volume object `sha256:f2e0c81d553b00db89e63b50adceeab69da3e997e4bdac382aa4c8585c709f7c` (2,560 bytes).
- Recorded source watermark `proof:386cf454605e111e5a033642dd8d248742a97291ffde0f3d6891b0b2d22bdbf5`.
- Explicitly inventoried and deleted every inner Fabric container, image, volume, and managed network. The resulting inner inventories were empty while public Core readiness remained HTTP 200 and the protected registry/object hashes were unchanged.
- Reconstructed one image, one volume, project `m6b-recovery`, and service `worker` from Core only.
- Restored `/data/proof.txt` contained `m6b-protected-bytes` and matched the exact pre-loss SHA-256 `386cf454605e111e5a033642dd8d248742a97291ffde0f3d6891b0b2d22bdbf5`.
- The reconstructed workload was non-privileged with a read-only root, all capabilities dropped, `no-new-privileges`, bounded resources, no host port, and the expected private project network.
- Core contained the ordered event trail: declared, captured, reconstructed. No success event was written for an earlier failed extraction attempt, demonstrating fail-closed completion recording.

Full retained compatibility gate:

~~~text
npm run test:baseline
~~~

Result: React build passed; migration/replay 14 passed; Core 23 passed with one environment-gated PostgreSQL test skipped; Agent API 46 passed; DAO orchestrator 38 passed; repository runner 5 passed; Fabric Gateway 9 passed; resolved Compose isolation and Compose validation passed. The skipped PostgreSQL case passed separately against a fresh database with migrations 001–008.

## Known limitations

- Local Docker Desktop still uses the M6A privileged outer `dind-rootless` fixture; the inner daemon is rootless. Production remains the separately provisioned unprivileged OS-user topology and requires the isolation validator.
- Protected archives are capped at 128 MiB per transfer in this bootstrap implementation. Large production datasets need chunked/object-native snapshot transport in a successor capability.
- The current snapshot method is a quiesced Docker-volume tar with an optional application watermark. It does not itself coordinate database-consistent snapshots; a capability must quiesce or produce a consistent watermark before capture.
- M6B protects local content-addressed objects from Fabric deletion, but off-host replicated backup policy remains part of the final recovery hardening milestones.

## Rollback

Atomically reactivate `qwatch.world.tool-gateway@1`, drain Fabric AgentRuns, and restore the prior World Router/Fabric Gateway images. Do not delete migration 008 rows, protected archive objects, recovery events, or `fabric-daemon-data`. Existing M6A workloads and all legacy compatibility paths remain usable; M6B adds no model-facing tool and changes no public HTTP contract.
