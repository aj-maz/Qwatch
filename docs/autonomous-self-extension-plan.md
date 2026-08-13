# Autonomous self-extension controller plan

Status: Complete — autonomous run-local self-extension live-accepted

## M18F — Public documentation truth cutover

The implementation reports contain the final receipts, but the human-facing Fumadocs handbook still describes the M12 echo fixture and labels automatic gap-to-capability planning as future work. Public architecture documentation must reflect the live-accepted system without implying installation-wide or write authority.

- [x] Replace the fixture-era self-extension page with the implemented create/test/smoke/publish/activate/invoke lifecycle.
- [x] Update the autonomy, Capability, World, security, extension-index, and tour mental models.
- [x] Add the Cactus live acceptance as a concise worked example with its verification boundary.
- [x] Validate internal links/frontmatter, typecheck MDX, and produce a clean Fumadocs production build.
- [x] Write the M18F implementation report and commit the documentation milestone.

## Failure exposed by Cactus governance discovery

The root investigator can recognize that it lacks deterministic Cactus/Tally organization discovery, but it cannot close that gap itself. Qwatch currently contains three disconnected pieces:

1. public Fabric build/stack primitives;
2. immutable capability, image, dataset, tool-catalog, and World records; and
3. an internal `createRunLocalExtension` fixture with a hard-coded echo interface.

There is no agent-callable controller connecting gap definition, bounded source, isolated build, test execution, smoke invocation, immutable publication, run-local activation, immediate use, and retry. The investigator therefore recommends a manually implemented capability even though Section 11 of the Capability OS specification requires it to create and use the missing capability during the investigation.

## Required loop

```text
recognize missing capability
  → define objective, assumptions, interface, source, and tests
  → build and test an OCI image inside rootless Fabric
  → smoke-invoke it with the original task input
  → publish immutable schema/image/capability/catalog records
  → atomically activate a run-local successor World
  → return the smoke result immediately
  → invoke the extension again through a stable controller or its new alias
  → record limitations and failures without corrupting the parent World
```

The chat agent never receives Core credentials, Docker authority, host mounts, or unrestricted host execution. Failed builds, tests, and smoke invocations do not publish or activate a World.

## M18A — Self-extension authority contract

- [x] Define a bounded capability objective, threat assumptions, tool schema, build context, tests, and initial invocation contract.
- [x] Require run scoping, collision-resistant extension/tool names, explicit limitations, and secret-free inputs.
- [x] Validate a conservative JSON-schema subset for future gateway enforcement.
- [x] Bound source files, Dockerfile, commands, arguments, and expected result sizes.
- [x] Add adversarial fixtures for schema escape, path escape, secret material, oversized contexts, reserved aliases, and malformed objectives.
- [x] Write the M18A implementation report and commit the milestone.

## M18B — Isolated executable extension runtime

- [x] Add one-shot Fabric image test and invocation with no mounts, no capabilities, no host namespaces, bounded resources/output/time, read-only root, and explicit network policy.
- [x] Add protected Core-to-Fabric build/test/run clients without exposing the daemon or gateway token to agents.
- [x] Generalize run-local extension publication from the echo fixture to a supplied bounded tool definition.
- [x] Route World-pinned extension aliases by immutable image digest.
- [x] Prove failed build/test/invocation leaves the run-local World pointer unchanged.
- [x] Write the M18B implementation report and commit the milestone.

## M18C — Root-agent create, activate, use, and retry

- [x] Publish `capability_create` and `capability_invoke` through an immutable installation successor World.
- [x] Make `capability_create` build, test, smoke-run, publish, activate, and return the original invocation result in one audited tool run.
- [x] Make `capability_invoke` resolve only active run-local bindings and enforce their published schemas.
- [x] Teach the root investigator to use the controller when a capability gap blocks safe read-only work instead of recommending manual implementation.
- [x] Ensure later run-scoped AgentRuns inherit the activated World while old AgentRuns remain pinned.
- [x] Record build, test, activation, invocation, limitation, and failure provenance.
- [x] Write the M18C implementation report and commit the milestone.

## M18D — Rootless egress DNS hardening

The first real Cactus attempt falsified the assumption that Docker's default `bridge` alone provides usable DNS inside the nested rootless Fabric daemon. Agent-authored images built and passed offline tests, but explicit-egress smoke invocations returned `Name does not resolve`; no run-local World was activated.

- [x] Give only explicit-`egress` one-shot containers bounded DNS resolvers while keeping test/default containers networkless.
- [x] Add regression coverage proving the Docker request contains no DNS authority for `none` and the bounded resolver list for `egress`.
- [x] Deploy the fix and prove a real agent-authored image can resolve and fetch the exact public Cactus URL.
- [x] Write the M18D implementation report and commit the milestone before repeating live acceptance.

## M18E — Atomic activation event identity

The post-DNS live retry built, tested, and smoke-ran an agent-authored public-reader capability, then falsified a storage assumption during atomic publication. `appendEvent` generates an event identity when callers omit the optional field, while PostgreSQL `activateWorld` inserted the missing value directly into the non-null `events.event_id` column. The activation transaction rolled back and correctly left the run without an active generated World.

- [x] Make atomic World activation assign the same generated event identity and correlation fallback as ordinary event append.
- [x] Add PostgreSQL regression coverage for activation events whose callers omit `eventId`.
- [x] Prove failed activation remains atomic and successful activation records exactly one event plus its pointer.
- [x] Deploy the fix and repeat live acceptance in a fresh agent conversation.
- [x] Write the M18E implementation report and commit the milestone before completing live acceptance.

## Live acceptance — the motivating gap

- [x] Give the investigator a selected DAO run and ask it to discover governance through Cactus/Tally when no suitable capability exists.
- [x] Observe the agent call `capability_create` with bounded source and tests.
- [x] Verify Fabric builds/tests the image and the smoke invocation produces a useful result.
- [x] Verify a run-local World becomes active and exposes the new alias.
- [x] Invoke the extension again through `capability_invoke` or a newly pinned AgentRun.
- [x] Confirm the parent installation World and prior AgentRuns remain unchanged and rollback remains pointer-only.
- [x] Run the complete Qwatch baseline and document exact live receipts.

## Non-goals and authority boundary

- No transaction signing, broadcasting, treasury action, protocol mutation, or upstream repository write.
- No Core/Fabric socket, database credential, backup credential, or host filesystem access for generated code.
- No automatic installation-scope promotion of generated code in M18; generated extensions are run-local.
- No claim that passing generated tests proves semantic correctness. The agent must return limitations, and independent replay/adversarial promotion remains required before broader scope.
