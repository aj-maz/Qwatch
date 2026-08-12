# World Tool Gateway operations

M5 replaces the Agent API's static DAO MCP registration with a catalog compiled from the invoking AgentRun's immutable World. Compatibility calls still execute through the retained DAO orchestrator adapter, but only the World Router holds that downstream credential.

## Runtime boundary

- Agent API receives `QWATCH_TOOL_GATEWAY_URL` and `QWATCH_TOOL_GATEWAY_TOKEN`. It does not receive `DAO_CAPABILITY_TOKEN`.
- World Router receives the legacy adapter URL and `LEGACY_CAPABILITY_TOKEN`.
- DAO orchestrator remains the compatibility implementation for the imported aliases.
- Tool definitions, bindings, and the active installation World live in Core. Internal schemas are registered but never returned by the public catalog endpoint.
- Codex App Server receives the resolved definitions as experimental `dynamicTools` when each thread starts. App Server's default local Code Mode host must remain enabled for dynamic dispatch.

## Authenticated interfaces

The Agent API uses these internal World Router routes:

~~~text
GET  /internal/core/tools/catalog?agentRunId=<agent-run-id>
POST /internal/core/tools/call
Authorization: Bearer <QWATCH_TOOL_GATEWAY_TOKEN>
~~~

The call body is:

~~~json
{
  "agentRunId": "agent-run-...",
  "name": "run_get_context",
  "arguments": { "runId": "..." }
}
~~~

Catalog reads resolve the exact World pinned on the AgentRun. Calls additionally require that AgentRun to be `running`, validate arguments against the immutable schema, and verify the World's exact capability/version binding. A missing, terminal, ambiguous, or mismatched run fails closed.

## Durable records

Every accepted call creates:

- one protected request object;
- a `qwatch_core.tool_runs` row pinned to AgentRun, World, alias, capability, version, and operation;
- a `tool.run.requested` event;
- one protected result or bounded error object; and
- a terminal `tool.run.completed` or `tool.run.failed` event.

ToolRun identity and pinning fields are immutable. Only `running` to one terminal state is permitted, and terminal rows cannot be updated or deleted. The credential scope records World, AgentRun, capability, version, operation, and bounded resource identifiers; raw credentials are neither journaled nor returned to Codex.

## Compatibility and successor behavior

`qwatch.world.legacy-wrapped@1` has no explicit tool-catalog field, so its already-pinned AgentRuns resolve the immutable 14-tool compatibility catalog. The active installation pointer now targets `qwatch.world.tool-gateway@1`, whose explicit catalog contains the same 14 public aliases and three hidden internal schemas.

A successor World may bind a different immutable catalog. A new child pinned to that successor sees its catalog on thread start without an Agent Broker restart. Existing AgentRuns continue resolving their original World and catalog.

## Checks

Run the complete retained gate:

~~~text
npm run test:baseline
~~~

Check public readiness through the router:

~~~text
curl -fsS http://127.0.0.1:4500/health/ready
~~~

Expected readiness includes `qwatch.world.tool-gateway@1`, `mirrorHealthy: true`, and `agentBrokerReady: true`.

For incident diagnosis, correlate the bounded AgentRun `tool_lineage` entry with `qwatch_core.tool_runs.tool_run_id`. Never print protected request/result objects or credential values into logs or tickets.

## Rollback

Atomically move the installation active pointer back to `qwatch.world.legacy-wrapped@1`, then restore the M4B Agent API and World Router images. Do not delete migration 007, catalog manifests, ToolRuns, events, or protected objects; they remain immutable audit evidence. Existing M5 AgentRuns stay pinned to their original World while they drain. Convex compatibility data and the DAO orchestrator adapter are unchanged.
