# M5 — World-pinned dynamic tool catalog

## Scope

This milestone replaces static DAO MCP injection with an immutable, World-pinned dynamic tool catalog. It imports all 14 compatibility aliases and three internal schemas, resolves every catalog and call from the invoking AgentRun's World, persists native ToolRuns and scoped lineage, removes the downstream DAO credential from the Agent API, and retains the legacy capability implementation behind the World Router.

## Implementation

- Added one canonical schema source for the exact 14 public investigator aliases and three hidden internal operations, including the Section 14 capability/version/operation mappings.
- Published 17 immutable schema catalog entries, the native capability versions, the legacy adapter capability, and `qwatch.tool-catalog.current-investigator@1` as content-addressed Core records.
- Materialized and activated successor World `qwatch.world.tool-gateway@1`, parented to `qwatch.world.legacy-wrapped@1`, with exact capability bindings and Agent Broker cognitive routing.
- Added authenticated World Router catalog and call interfaces. Resolution uses the explicit AgentRun ID and fails when a legacy run-ID fallback is ambiguous.
- Added migration `007_world_tool_gateway` and a native ToolRun lifecycle. Request, result, and error payloads are protected objects; immutable events record bounded lineage; database triggers enforce identity, pinning, transition, terminal-update, and delete invariants.
- Scoped each downstream call to World, AgentRun, capability ID/version, operation, and bounded resources. The Agent API now holds only the gateway token; the World Router alone holds the legacy adapter credential.
- Preserved the legacy adapter response envelope and propagated the gateway's opaque ToolRun ID through the DAO orchestrator.
- Compiled the exact World catalog into Codex App Server `dynamicTools` at thread start and handled bidirectional `item/tool/call` requests. The thread-to-AgentRun association prevents calls from drifting to another World.
- Kept App Server's default local Code Mode host enabled. Official OpenAI documentation identifies that host as the App Server default; disabling it prevented dynamic dispatch even though thread creation succeeded. See the [Codex App Server protocol](https://developers.openai.com/codex/app-server/).
- Added `docs/world-tool-gateway-operations.md` for boundary, checks, failure behavior, and rollback.

## Test evidence

Focused gates proved:

- all 14 public aliases and three internal schemas materialize idempotently;
- internal schemas are not exposed to model threads;
- old AgentRuns retain the 14-tool compatibility catalog;
- a child pinned to a successor World sees a newly added capability without broker restart;
- exact legacy response envelopes survive gateway forwarding;
- native capability lineage and credential scope are pinned correctly;
- invalid schemas, inactive runs, and binding drift fail closed;
- authenticated HTTP catalog/call routes preserve the boundary; and
- the App Server launch has no static DAO MCP configuration or downstream credential.

A fresh isolated PostgreSQL database applied migrations 001–007 and passed the adapter gate, including a real ToolRun row, scoped metadata, immutable transition trigger, and all earlier preservation invariants. The database was removed after the test.

Full retained compatibility gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite production build: passed.
- Migration/replay baseline: 14 passed, 0 failed.
- Core plane: 18 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run and passed separately against the fresh database.
- Agent API: 46 passed, 0 failed.
- DAO orchestrator: 38 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

Live evidence:

- Built and rolled the DAO orchestrator, World Router, and Agent API without deleting retained volumes.
- Applied migrations 001–007; materialized 17 schema versions and one tool catalog; activated `qwatch.world.tool-gateway@1` while retaining the legacy World and previous pointer.
- Verified that Agent API lacks `DAO_CAPABILITY_TOKEN` and has only the gateway token; World Router holds the legacy adapter token.
- An authenticated catalog read from the Agent container returned exactly the 14 public aliases.
- Public `/health/ready` returned 200 with `qwatch.world.tool-gateway@1`, `mirrorHealthy: true`, and `agentBrokerReady: true`.
- A live Codex chat was instructed to call `run_get_context` and return only its non-guessable ToolRun ID. The NDJSON stream emitted dynamic tool start/completion and returned `tool-run-f00b86c5-ae0d-41d5-94e9-afe2ea638018`.
- Core matched that ID to completed AgentRun `agent-run-5e8fccac-865c-48cf-b51d-cfaf53f403fa`, World `qwatch.world.tool-gateway@1`, one `dynamicToolCall` lineage entry, binding `qwatch.run.context-read@1/read`, and credential scope containing the same AgentRun and World.

## Known limitations

- The 14 imported aliases still execute in the DAO orchestrator through the retained legacy adapter. M7 extracts the repository family into a versioned Fabric stack; M9 cuts over the remaining domain families.
- Tool request/result/error payloads are protected Core objects, but M5 does not introduce an external secret manager. Existing local RPC-resource policy remains in force.
- The App Server dynamic-tool interface and its local Code Mode host are experimental. The generated protocol types and live fixture are retained as compatibility evidence, and upgrades must rerun the M5 gate.
- Catalogs are fixed for a thread because its AgentRun and World are fixed. A capability change requires a successor World and new AgentRun; it never mutates an existing run.
- Run-ID fallback exists only for compatibility callers and rejects ambiguity. Agent Broker always supplies the exact AgentRun ID.

## Rollback

Atomically reactivate `qwatch.world.legacy-wrapped@1`, restore the M4B Agent API and World Router images, and let already-pinned M5 AgentRuns drain. Migration 007 and all ToolRuns, catalog manifests, protected objects, and events are additive immutable evidence and must remain. The legacy DAO orchestrator and Convex interfaces were not removed, so compatibility execution can resume without data conversion.
