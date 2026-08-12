# M7 — Versioned repository runner interfaces

## Scope

This milestone makes the existing repository analysis boundary the first versioned Fabric application stack. It preserves checkout, workspace, profile, deployment extraction, search, read, compile, fact extraction, and Slither behavior while moving execution behind the protected Fabric Gateway and publishing verified runner artifacts into Core objects.

## Implementation

- Added an exact dual-runner parity harness over a pinned local Git repository. It compares profile/intake, address extraction, search, exact read, compile inventory, fact extraction, and deterministic Slither output byte-for-byte and retains path/body/symlink bounds.
- Fixed a parity-discovered macOS canonical-path bug where `/var` versus `/private/var` could leak a long host-relative read path instead of the repository-relative path.
- Made the runner root configurable for isolated fixtures and changed the packaged image command from development watch mode to `npm start`.
- Added immutable `qwatch.repository.runner-stack@1`, nine declared interface references, image source/context metadata, `qwatch.tool-catalog.repository-runner@1`, and successor `qwatch.world.repository-runner@1`.
- Added a reproducible Core-authenticated deploy command that builds fixed image `qwatch-fabric/repository-runner:v1`, reconciles one protected stack shape, stores deployment evidence as a Core object, and appends `repository.runner.deployed`.
- Added the only allowed runner ingress: port 14600 inside the nested daemon namespace, reachable solely from the outer internal Fabric control network. The Fabric Gateway allows only the seven compatibility runner HTTP paths and supplies the runner token itself.
- Routed DAO orchestrator's existing runner client through World Router and the protected gateway while retaining the same request/response contract and the outer runner for pointer/config rollback.
- Added Core artifact publication. Intake/profile, extraction, compile, facts, and Slither responses are reserialized exactly; declared size and SHA-256 must match before `putObject`, after which the compatibility artifact reference gains `objectId` and `byteHash`.
- Added `scripts/deploy-fabric-runner.mjs` and `scripts/verify-fabric-runner-live.mjs` plus operator/rollback instructions.

## Test evidence

Focused gates:

- Repository runner: 6 passed. The dual-instance fixture compares all nine semantic interface areas (checkout/workspace are asserted through pinned intake/layout) and all seven compatibility HTTP operations, including deterministic Slither findings and symlink escape rejection.
- Core Plane: 28 total; 27 passed, 0 failed, one environment-gated PostgreSQL test skipped. This includes M7 catalog/World idempotency, nine interface references, authenticated proxying, exact artifact hash/size verification, immutable object reads, and bounded client/control paths.
- Fabric Gateway: 11 passed, 0 failed. This proves the fixed image/port/volume shape, read-only root, dropped capabilities, `no-new-privileges`, CPU-memory-PID caps, absence of Core/RPC variables, authenticated route allowlist, build, reconcile, and proxy behavior.
- Resolved Compose isolation contract passed after the cutover configuration.

Full retained baseline:

~~~text
npm run test:baseline
~~~

Result: React build passed; migration/replay 14 passed; Core 27 passed with one environment-gated PostgreSQL test skipped; Agent API 46 passed; DAO orchestrator 38 passed; repository runner 6 passed; Fabric Gateway 11 passed; resolved Compose isolation and Compose validation passed.

Live Fabric evidence:

- Activated `qwatch.world.repository-runner@1` with public readiness HTTP 200.
- Built `qwatch-fabric/repository-runner:v1` as image `sha256:5adf1c5923865c21495cacc5ff9c70786ae6063c2cc377364c3005b24e42d048` from deterministic context hash `75f6c84af1b6a19e0f7add8bb9a97cd97cb0d7035b232deeb66b083585441a5a` (51,200-byte tar).
- Reconciled manifest hash `83b0c6b3add43a1a7b5ee4d94d4ad5290cda91c9388b105189069ba5665a1264` with 2 GiB, 2 CPUs, 256 PIDs, read-only root, all capabilities dropped, `no-new-privileges`, no privilege/binds/devices, private project network, one named work volume, and control-network-only ingress.
- Inspected the inner environment: only runner token/port/root plus base image PATH/version variables; no Core, database, object-store, RPC, Docker, or recovery authority.
- Ran live intake/search/read through the new route against `transmissions11/solmate` pinned at commit `89365b880c4f3c786bdd453d4b8e8fe410344a69`.
- The profile covered 74 files and 578,645 analyzed bytes. Exact search/read resolved `src/test/Auth.t.sol:20:1`.
- Core stored the 7,158-byte profile as `sha256:7ada2f9c2838701f498cbbd2660f2e6fc8a68da48d30214aafe23b8d1aba30fb`; object ID, database byte hash, and runner content hash were identical.
- Core stored deployment evidence as `sha256:02a94330c486a6e1060ca50dac93b064546285be56f7d46c616c7b4d5110fcc0`.

## Known limitations

- The M7 toolchain image is large because it includes Foundry and Slither. M6B's bootstrap 128 MiB archive-transfer cap is unsuitable for protecting this image tar. The immutable source/context record makes it reproducible, and the live work volume is retained, but protected source-rebuild recovery must be added before the final disaster-recovery seal.
- The fixed ingress is bound to `0.0.0.0:14600` only inside the nested daemon container's network namespace. The outer daemon has no host-published port. Production provisioning must retain the private control-network/firewall invariant.
- Existing long-running runs remain pinned to their original World/catalog. The outer Compose runner remains available solely for rollback until M11 drain/activation proof.
- Live proof covered intake, profile, search, and exact read on a public repository. Deterministic local parity covers extraction, compile artifact inventory, fact extraction, and Slither without relying on mutable external tool output.

## Rollback

Reactivate `qwatch.world.fabric-foundry@1`, restore DAO orchestrator `REPO_RUNNER_URL` to `http://repo-runner:4600`, and restart World Router/DAO orchestrator. Do not delete the M7 World/catalog, source/deployment evidence objects, inner image, or runner work volume. Core artifacts are additive and immutable; the compatibility runner and all pre-M7 Worlds remain intact.
