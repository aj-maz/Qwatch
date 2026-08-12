# M6A — Isolated rootless Fabric and Foundry gateway

## Scope

This milestone creates the separate agent-owned execution boundary: operator provisioning and isolation validation, a dedicated rootless Docker universe, authenticated Fabric Gateway, mandatory workload limits, and five World-pinned Foundry tools for status, image build, stack reconciliation, inspection, and removal. Protected durable snapshots and total-loss reconstruction remain M6B.

## Implementation

- Split Stage 6 into independently testable M6A execution-isolation and M6B protected-recovery milestones.
- Added Ubuntu/systemd provisioning assets for distinct `qwatch-core`/`qwatch-fabric` users, non-overlapping subordinate IDs, separate rootless daemons/data roots, removal from the host Docker group, and a capped Fabric user slice.
- Added a fail-closed isolation-snapshot validator covering users, UID/GID ranges, rootless identity, sockets, data roots, mounts, credentials, public ports, and CPU/memory/Core reserves.
- Added a separate local rootless Docker daemon with a dedicated data volume, internal control network, daemon-only egress, no published ports, and an outer resource cap.
- Added a non-privileged, capability-free, read-only, mount-free Fabric Gateway. It is the only component that translates Foundry manifests into inner Docker Engine calls.
- Added deterministic bounded build contexts and the `qwatch-fabric/` image namespace.
- Added idempotent labeled stack reconciliation with named volumes, private bridge networks, default/max CPU-memory-PID controls, dropped capabilities, `no-new-privileges`, read-only roots, and no bind mounts, devices, host namespaces, privilege, or published ports.
- Added `qwatch.fabric.foundry@1`, five immutable schemas, `qwatch.tool-catalog.fabric-foundry@1`, and successor World `qwatch.world.fabric-foundry@1` without mutating the M5 catalog or existing runs.
- Routed Foundry calls through World Tool Gateway, retaining native ToolRuns, protected payloads, exact AgentRun/World/capability scope, and the compatibility result envelope.
- Added a resolved-Compose isolation contract and updated the migration inventory to classify `fabric-daemon-data` as quiesced M6A compatibility state.
- Added `docs/rootless-fabric-operations.md` for provisioning, validation, boundaries, limits, diagnosis, and rollback.

## Test evidence

Focused Fabric gate: 7 passed, 0 failed. It verifies deterministic safe build tar creation, rootless daemon validation, image namespace enforcement, idempotent reconciliation, exact service limits, no privileged/host features, durable-volume retention on stack removal, HTTP authentication, native credential scope, and safe/unsafe operator snapshots.

Focused Core gate: 21 tests total; 20 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run. It verifies an idempotent M6A catalog/World successor with 19 public tools and three internal schemas plus the native Fabric adapter envelope/scope.

The resolved Compose isolation contract passed and proves:

- no service mounts a Docker socket;
- Fabric daemon has only private control plus daemon-only egress and no published port;
- Fabric Gateway has no Core/DB/recovery environment key, mount, privilege, capability, public port, or egress membership;
- World Router has gateway authority but no Docker endpoint; and
- Agent API has no Fabric network or gateway credential.

Full retained compatibility gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite production build: passed.
- Migration/replay baseline: 14 passed, 0 failed.
- Core plane: 20 passed, 0 failed, one environment-gated PostgreSQL test skipped.
- Agent API: 46 passed, 0 failed.
- DAO orchestrator: 38 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Fabric Gateway: 7 passed, 0 failed.
- Resolved Compose isolation and Compose validation: passed.

Live evidence:

- Fabric daemon reported rootless mode, dedicated root `/home/rootless/.local/share/docker`, a distinct daemon ID, and zero initial inner images/containers while the outer Qwatch stack was already running.
- Fabric Gateway built `qwatch-fabric/m6a-fixture:v1` inside that daemon and reconciled a bounded `m6a-live/worker` fixture.
- Activated `qwatch.world.fabric-foundry@1`; public readiness returned 200 with healthy mirror and Agent Broker. Core contained two immutable tool-catalog versions.
- A fresh Sol root AgentRun dynamically discovered `fabric_image_build` and `fabric_stack_reconcile`, built `qwatch-fabric/m6a-agent:v1`, started `m6a-agent/worker`, and returned manifest hash `7f94297ba75e5ce09f790030fdfbab00ef7f9c2c2137cfef7816aab6bc01b90a`.
- Core recorded AgentRun `agent-run-e36aa43b-6b80-49c4-9690-51fd0632dae2` completed on the M6A World with exactly those two dynamic calls and two completed `qwatch.fabric.foundry@1` ToolRuns scoped to the same AgentRun and World.
- The inner worker was running with 512 MiB, 0.5 CPU, 128 PIDs, read-only root, all capabilities dropped, `no-new-privileges`, no binds, no port bindings, no privilege, and its project network.
- The outer gateway had no mounts/binds, no Core variables, no privilege, all capabilities dropped, and only the internal control network.

## Known limitations

- Docker Desktop's local integration harness uses the official `dind-rootless` image with an outer privileged container because nested rootless namespaces require it. The production path is the provided separate unprivileged OS-user daemons; its snapshot validator must pass on the target VPS before activation. This repository run did not mutate or certify a remote VPS.
- M6A retains daemon state in `fabric-daemon-data`. It is quiesced compatibility state, not yet a protected recovery source. M6B adds Core-owned deployment/volume/snapshot records and proves total deletion/reconstruction.
- Workload networks permit outbound access but have no host port bindings. A later explicit ingress interface may proxy selected services; direct public publishing remains forbidden.
- The build interface accepts arbitrary userspace Dockerfiles by design. Its durable safety boundary is the separate rootless daemon, not a package or command allowlist.
- M6A does not yet package the legacy repo-runner into Fabric; that versioned parity cutover is M7 after M6B recovery exists.

## Rollback

Atomically reactivate `qwatch.world.tool-gateway@1`, drain existing M6A AgentRuns, disable Fabric bindings, and restore the M5 World Router image if necessary. Retain Core catalog/World/event/ToolRun evidence and keep `fabric-daemon-data` until M6B snapshots are available. The legacy adapter, current repo-runner, Core storage, Convex data, Codex home, and compatibility HTTP routes remain unchanged.
