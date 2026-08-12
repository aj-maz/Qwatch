# Runtime seal operations

M12 leaves the development Compose stack observable and puts the irreversible production boundary in `compose.production.yaml`. The production overlay removes development bind mounts and watchers, hides database administration ports, places the old orchestrator and direct runner behind the `legacy-recovery` profile, and enables the Core legacy-write seal.

## Evidence inputs

Before production startup, preserve these values from `node src/activate-m12.mjs`:

- `M12_CONFORMANCE_REPORT_HASH`: the 64-character signed Section 25 report hash;
- `M12_LEGACY_ARCHIVE_OBJECT_ID`: the immutable `sha256:` legacy archive object; and
- all required database, Core, Fabric, legacy-read, and internal application secrets named by `compose.production.yaml`.

The runtime refuses to seal without the observation flag implicit in the production overlay, a valid conformance hash, and a content-addressed archive object ID. Once sealed, the shadow-write boundary rejects application and legacy-service writes. Only `kernel.projection-engine@1` may update the compatibility projection, and only with both native event and object lineage.

## Validate and deploy

~~~sh
node scripts/validate-production-compose.mjs
docker compose -f compose.yaml -f compose.production.yaml config
docker compose -f compose.yaml -f compose.production.yaml up -d --build
~~~

Do not enable `legacy-recovery` during normal operation. It exists only to run the retained immutable compatibility reference in an isolated recovery window. `development-only` similarly keeps the Convex dashboard out of production.

After startup, require `/health/ready` to report `qwatch.world.parity-complete@1`, `mirrorHealthy: true`, and `agentBrokerReady: true`. The Core event `bootstrap-m12-seal-activated` must exist exactly once and its payload must be the immutable completion object.

## Recovery drills

Core recovery uses a consistent PostgreSQL dump plus the content-addressed object store. Restore both into fresh targets, then verify the active installation pointer, the activation event, `qwatch.world.legacy-wrapped@1`, the completion object, and the legacy archive object before admitting traffic. Core must remain independently readable while Fabric is absent or rebuilding.

Fabric total-loss recovery follows `docs/rootless-fabric-operations.md`: inventory the exact declared deployment, confirm protected image and volume snapshots in Core, delete only that deployment's Fabric resources, verify Core readiness, reconstruct through the authenticated Core route, and compare every source watermark. Never treat an unverified reconstruction as success.

## Rollback

Rollback is a compare-and-swap pointer change to `qwatch.world.legacy-compatible@1` followed by event catch-up from the M12 activation sequence. Do not delete M12 events, objects, catalog versions, Worlds, Fabric archives, or the original wrapped World. If the compatibility reference itself must run, activate the explicit `legacy-recovery` profile only after isolating it from new-work admission.
