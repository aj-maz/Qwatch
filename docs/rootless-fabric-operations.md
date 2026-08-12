# Rootless Fabric operations

M6A introduces a separate agent-owned Docker universe behind an authenticated Fabric Gateway. Agent API and model containers never receive a Docker socket, Docker endpoint, Fabric credential, Core credential, or Fabric network membership. Core resolves the invoking AgentRun's World and calls the gateway with an exact scoped capability envelope.

## Production provisioning gate

The supported operator target is an Ubuntu/systemd host with Docker rootless prerequisites already installed. Review, then run:

~~~text
sudo ops/rootless-fabric/provision-ubuntu.sh --print-plan
sudo ops/rootless-fabric/provision-ubuntu.sh
~~~

The script creates distinct `qwatch-core` and `qwatch-fabric` users, refuses unexpected pre-existing subordinate-ID ranges, assigns non-overlapping UID/GID ranges, removes Fabric from the host Docker group, installs two rootless user daemons, assigns distinct `/srv/qwatch/{core,fabric}/docker` data roots, and caps the Fabric user's systemd slice.

The operator must apply site-specific firewall and filesystem quota/reserve policy before activation. Fabric may have outbound registry/service access, but no Fabric-published port may bind a public interface directly. Reserve Core memory and disk independently of Fabric's maximum.

Capture the resulting host facts using the shape in `ops/rootless-fabric/isolation-snapshot.example.json`, then run:

~~~text
node ops/rootless-fabric/validate-isolation.mjs /protected/path/isolation-snapshot.json
~~~

Do not activate Fabric unless the result is `ok: true`. The validator fails on overlapping IDs, shared/rootful daemons, shared sockets/data roots, host Docker group membership, Core/socket mounts, Core/recovery environment keys, direct public Fabric ports, or missing CPU/memory/Core reserves.

## Local integration topology

Compose uses `docker:28-dind-rootless` as an isolated integration daemon with its own `fabric-daemon-data` volume. Docker Desktop requires the outer daemon fixture to be privileged so nested rootless namespaces can start; this is not the production topology. The inner daemon must still report `name=rootless` and `/home/rootless/.local/share/docker` before the gateway becomes ready.

- `fabric-control` is an internal network shared only by Fabric daemon, Fabric Gateway, and World Router.
- `fabric-egress` is joined only by the Fabric daemon for image pulls and workload outbound access.
- No Fabric service publishes a host port.
- Fabric Gateway is read-only, capability-free, non-privileged, mount-free, and resource capped.
- World Router receives only the gateway URL/token; it does not receive direct daemon authority.
- Agent API joins no Fabric network and receives neither Fabric daemon nor gateway authority.

Validate the fully resolved Compose boundary:

~~~text
node scripts/validate-fabric-compose.mjs
~~~

## World tools

`qwatch.world.fabric-foundry@1` adds five public tools to the 14 compatibility aliases:

- `fabric_status`
- `fabric_image_build`
- `fabric_stack_reconcile`
- `fabric_stack_inspect`
- `fabric_stack_remove`

Every call still traverses World Tool Gateway and creates a native ToolRun. Fabric Gateway accepts only `qwatch.fabric.foundry` credential scopes containing the exact AgentRun and World.

Built tags must use `qwatch-fabric/`. Build contexts are deterministic tar streams, limited to one MiB, 100 files, safe relative paths, and bounded Dockerfile/file sizes.

Stack manifests permit only image, command, environment, declared volumes, and resource settings. The gateway rejects unknown fields. Each service receives defaults of 512 MiB, 0.5 CPU, and 128 PIDs; maxima are 2 GiB, 2 CPU, and 512 PIDs. Containers drop all capabilities, enable `no-new-privileges`, default to a read-only root filesystem, use named volumes only, and have no bind mounts, devices, host namespaces, privilege, or host port bindings.

## Readiness and diagnosis

Public readiness continues through the World Router:

~~~text
curl -fsS http://127.0.0.1:4500/health/ready
~~~

Expected active World: `qwatch.world.fabric-foundry@1`.

Fabric Gateway `/health/ready` is intentionally not host-published. Check it from the gateway container and confirm `rootless: true`, the dedicated root, and resource policy. Correlate model activity with Core `agent_runs.tool_lineage` and `tool_runs`; never copy protected request/result objects or tokens into an incident ticket.

## Protected deployments and recovery

M6B makes the Core Plane, rather than the Fabric daemon, authoritative for reconstructable deployments. Declare a canonical `qwatch-fabric-deployment-v1` manifest through the authenticated internal Core route. Every declaration is pinned to an existing World and names its project, bounded services, and durable volumes. Volume registrations include a logical dataset ID, mount target, helper image, snapshot method, and optional source watermark.

Capture only after the deployment is quiesced or its source watermark represents a consistent application-level boundary. Core asks the private gateway to export each unique image and registered volume, verifies and stores the bytes as content-addressed objects, then appends `fabric.snapshot.captured`. Image archives, volume registrations, and snapshots are immutable PostgreSQL records. The model-facing tool catalog does not expose the protected byte-transfer routes.

The authenticated operator sequence is:

~~~text
POST /internal/core/fabric/deployments
POST /internal/core/fabric/deployments/{deploymentId}/capture
GET  /internal/core/fabric/deployments/{deploymentId}
POST /internal/core/fabric/deployments/{deploymentId}/reconstruct
~~~

Reconstruction refuses a deployment with no protected image or any registered volume without a snapshot. It loads the protected images, restores every volume through a disposable helper, reconciles the exact pinned manifest, and only then appends `fabric.deployment.reconstructed`. The restore helper has no network, drops all capabilities, enables `no-new-privileges`, and mounts only the named target volume. Its disposable root filesystem must be writable because Docker's archive API rejects extraction through a read-only root even when the archive lands on a writable volume mount; the reconstructed workload itself retains a read-only root.

For a total-loss drill, first record the exact deployment ID, World, manifest hash, image/archive hashes, volume snapshot hashes, service identities, and application-level byte checksums. Resolve and list the inner Fabric resources before deletion. Delete only those explicit inner containers, images, volumes, and managed networks; do not delete the Fabric daemon, Core database, Core object volume, registry rows, or recovery events. Confirm the inner inventory is empty and public readiness still reflects healthy Core. Invoke reconstruction, then verify:

- the same World revision and deployment manifest hash;
- the same service/project/volume identities;
- exact application-level durable-data checksums;
- least-privilege workload settings;
- an ordered declared/captured/reconstructed Core event trail; and
- unchanged protected object IDs and byte hashes.

A missing `fabric.deployment.reconstructed` event means the attempt did not complete and must not be treated as success. Re-running reconstruction is idempotent for the same immutable bundle.

## Versioned repository runner

M7 packages the compatibility repository runner as `qwatch-fabric/repository-runner:v1` and binds it through `qwatch.repository.runner-stack@1` in `qwatch.world.repository-runner@1`. Build and reconcile the pinned source through Core:

~~~text
node scripts/deploy-fabric-runner.mjs
node scripts/verify-fabric-runner-live.mjs
~~~

The deploy command sends only the repository runner Dockerfile, package manifest, and server source to the authenticated internal Core route. Core asks the protected gateway to build the fixed tag, reconciles the one fixed stack shape, and stores immutable deployment evidence. The verifier performs a real public GitHub checkout, requires a full commit SHA, checks exact search/read evidence, and requires the Core object ID to equal the runner artifact content hash.

The runner is reachable only through a fixed port in the nested daemon's network namespace. Docker Desktop displays that inner binding as `0.0.0.0:14600`, but the outer `fabric-daemon` service publishes no host port; only members of the internal `fabric-control` network can reach it. Fabric Gateway authenticates and allowlists the seven compatibility HTTP routes. World Router authenticates the legacy runner token and verifies artifact bytes, size, and SHA-256 before adding an immutable Core object ID.

The workload receives `RUNNER_TOKEN`, `PORT`, and `RUNNER_ROOT` only. It receives no Core URL/credential, Core object/database mount, RPC URL/credential, Docker socket, host bind, device, privilege, or host namespace. It has a read-only root, all capabilities dropped, `no-new-privileges`, one named `/work` volume, a bounded executable `/tmp`, 2 GiB memory, 2 CPUs, and 256 PIDs.

For rollback, set `REPO_RUNNER_URL` on DAO orchestrator back to `http://repo-runner:4600`, reactivate `qwatch.world.fabric-foundry@1`, and restart World Router/DAO orchestrator. Retain the inner image and `qwatch-fabric-repository-runner-work` volume until protected large-image/source reconstruction is available; the outer compatibility runner remains present during migration.

## Rollback

Atomically reactivate `qwatch.world.tool-gateway@1`, let Fabric AgentRuns drain, and disable the Fabric bindings. Restore the M5 World Router image if necessary. Fabric containers/images/networks/volumes may then be removed only after every durable deployment has a verified protected capture. Retain Core objects, Fabric recovery registry rows, events, catalogs, AgentRuns, ToolRuns, active-pointer history, legacy adapter, and Convex data; these are the reconstruction authority and must not be deleted.
