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

## Rollback

Atomically reactivate `qwatch.world.tool-gateway@1`, let M6A AgentRuns drain, and disable the Fabric bindings. Restore the M5 World Router image if necessary. Fabric containers/images/networks may then be removed, but retain `fabric-daemon-data` until M6B protected snapshots are proven. Core objects, events, catalogs, AgentRuns, ToolRuns, active-pointer history, legacy adapter, and Convex data are unchanged and must not be deleted.
