# M18B — Isolated executable extension runtime

## Outcome

Qwatch can now build, test, smoke-invoke, publish, activate, and later execute a supplied run-local capability without granting the agent Docker, Core, filesystem, or gateway credentials. The runtime accepts the normalized M18A contract and addresses images by the immutable Docker image ID returned after the build.

This milestone remains internal: no root-agent tool exposes the runtime yet. M18C will add that deliberately small controller surface.

## Fabric execution boundary

Every generated test and invocation receives a disposable container with:

- the dedicated rootless Fabric daemon;
- an immutable `sha256:*` image ID rather than a mutable tag;
- 512 MiB memory, 500 millicpu, 64 PIDs, a 120-second ceiling, and 1 MiB combined output;
- a read-only root plus a bounded disposable `/tmp`;
- all Linux capabilities dropped and `no-new-privileges` enabled;
- no mounts, devices, privileged mode, published ports, or host namespaces; and
- network disabled for tests and disabled by default for invocation, with `bridge` egress only when the normalized contract explicitly declares `egress`.

Invocation input is one bounded JSON environment value. Successful capability output must be one JSON object on stdout; non-zero exit, malformed multiplexed logs, malformed JSON, or excessive output fails closed. Test and invocation receipts retain hashes, byte counts, limits, and isolation facts rather than unbounded logs.

## Core and World behavior

Only authenticated Core calls the two protected Fabric extension endpoints. The chat agent receives neither the protected token nor daemon access.

Run-local publication now accepts the supplied description, input schema, output schema, gap evidence, assumptions, limitations, network policy, verified build receipt, image reference, and digest. It publishes versioned schema, dataset, image, capability, tool-catalog, receipt, and successor World records, then compare-and-swap activates the run pointer. Successive extensions form a parent-linked run-local World chain.

The World tool gateway forwards the digest pinned under the capability ID. A dedicated adapter executes only `qwatch.extension.*` bindings with operation `invoke`, so mutable image names cannot influence later calls. Old AgentRun World pins and parent Worlds remain immutable.

## Failure atomicity

The internal runtime orders authority as build → test → smoke invocation → independent output validation → publication → activation. Tests prove build failure, invocation failure, invalid smoke output, unverified receipts, and alias collision cannot move the active run-local World pointer. A valid result activates only after its published interface and verified image receipt exist.

## Verification

- Fabric Gateway: 14 tests passed, zero failures.
- Core Plane: 68 tests total, 64 passed, four PostgreSQL-dependent tests skipped, zero failures.
- Historical M12 immediate-child-use behavior remains green while the generalized fixture now carries the World-pinned image digest through dispatch.

## Next milestone

M18C will publish `capability_create` and `capability_invoke`, authorize them from the invoking AgentRun scope, teach the investigator to call them when safe read-only work exposes a missing capability, and record failure and limitation provenance for agent-visible retries.
