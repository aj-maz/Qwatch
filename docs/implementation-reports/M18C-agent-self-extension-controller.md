# M18C — Root-agent self-extension controller

## Outcome

Qwatch's root DAO investigator can now close a missing safe read-only capability gap itself. The installation World `qwatch.world.self-extending@1` exposes two stable tools:

- `capability_create` validates the authority contract, builds and tests the generated image, smoke-invokes it with the original arguments, independently validates the result, publishes immutable records, activates a run-local successor World, and returns that smoke result in the same tool call.
- `capability_invoke` resolves a generated alias only from the active World for the authorized run, validates its published input and output schemas, and invokes the World-pinned immutable image digest.

Generated aliases are also first-class World tools for later AgentRuns.

## Agent behavior

The investigator policy now requires the controller when a genuinely missing deterministic capability blocks safe read-only work. The generation contract tells the model to provide closed schemas, explicit assumptions and limitations, secret-free bounded source, offline fixture tests, the original invocation, and smoke assertions. The image entrypoint reads `QWATCH_CAPABILITY_INPUT` and emits exactly one JSON object.

The agent consumes the returned smoke result immediately. Its already-pinned thread can make further calls through `capability_invoke`; if build, test, or smoke validation fails, it uses the bounded failure to correct and retry while a concrete fix remains. Signing, broadcasting, private credentials, upstream writes, and redundant extensions remain forbidden.

App Server threads are now keyed to a deterministic dynamic-tool signature. When a new run-local World changes the catalog, the next AgentRun starts a fresh tool-aware thread with durable conversation continuity rather than reusing a thread whose tool definitions are stale.

## Authorization and provenance

The native Core controller requires the exact `qwatch.meta.capability-studio@1` credential scope, invoking AgentRun, World revision, and matching run resource. It selects the current active run-local parent when one exists, rejects catalog alias collisions, and never exposes the Fabric gateway token.

Build context hash and size, test receipt, smoke receipt, result size, image digest, request hash, assumptions, limitations, parent World, successor World, receipt object, and materialization evidence object are recorded. Failed contract/build/test/smoke/invocation attempts emit bounded run events containing a classification and message hash, never raw error text. Normal World Tool Gateway request/result/error provenance remains intact around both controller tools and generated aliases.

## Pinning behavior proven

The controller integration test starts an old AgentRun pinned to the M18 installation World, creates a Cactus-shaped extension, receives its smoke result, and invokes it again through `capability_invoke`. The old AgentRun still does not see the generated alias. A later AgentRun pinned to the active run-local successor sees and directly invokes the alias by the same immutable digest. The installation World remains readable and unchanged.

## Verification

- Core Plane: 71 tests total, 67 passed, four PostgreSQL-dependent tests skipped, zero failures.
- Agent API: 60 tests passed, zero failures.
- DAO Orchestrator: 57 tests passed, zero failures.
- Production TypeScript/Vite build passed; the existing chunk-size advisory remains non-blocking.

## Next milestone

The live acceptance will deploy the successor World and runtime, give the real investigator the motivating Cactus/Tally gap, observe it author and execute the capability in Fabric, re-invoke it from the run-local World, verify immutable receipts and pins, then run the complete repository baseline.
