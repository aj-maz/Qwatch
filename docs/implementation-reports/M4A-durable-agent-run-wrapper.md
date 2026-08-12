# M4A — Durable AgentRun wrapper

## Scope

This milestone moves Codex App Server ownership behind an Agent Broker while keeping every version-1 prompt, parser, sanitizer, recovery rule, and HTTP response contract unchanged. It adds durable World-pinned AgentRun lineage for all current model-backed paths. Child routing, coordination primitives, and restart reconstruction remain M4B.

## Implementation

- Added an Agent Broker that starts the Codex adapter, discovers models through `model/list`, requires an available Sol model with medium reasoning effort, and passes explicit model/effort values to each turn.
- Routed investigator chat, context compaction, structured analysis, RPC discovery, graph questions, dashboard composition, and feedback interpretation through typed profile/task contracts.
- Added authenticated fail-closed publication from Agent API to the Core World Router. A running envelope is durable before model invocation; a result is returned only after terminal persistence succeeds.
- Added migration 005 and Core lifecycle storage for profile, requested/final model, effort, World, scope, correlation, parent/root, protected input/output/error objects, thread/turn IDs, bounded tool lineage, numeric token telemetry, duration, and status.
- Added immutable start/terminal events, exact-scope World resolution with installation fallback, idempotent retry/conflict checks, and terminal update/delete rejection.
- Tool lineage excludes arguments, results, commands, and output. Persisted runtime failures contain a classification and message hash rather than raw error text.
- Preserved the current App Server prompts and output extraction in `codex-app-server.mjs`.

The App Server field selection was verified against the official [Codex App Server documentation](https://developers.openai.com/codex/app-server/), including model discovery, per-turn model/effort overrides, completed item events, reroute events, and token-usage notifications.

## Test evidence

Full compatibility gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite build: passed.
- Migration/replay baseline: 14 passed, 0 failed.
- Core plane: 14 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run.
- Agent API: 40 passed, 0 failed.
- DAO orchestrator: 38 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

The Agent Broker fixture invokes every current model-backed path and proves its exact profile, Sol-medium resolution, run scope, input/output, thread/turn, tool, token, status, success, and failure envelopes. Existing Codex progress, prompt-policy, recovery, conversation, dashboard, MCP, redaction, and API suites remain green.

Fresh PostgreSQL gate: 1 passed, 0 failed after applying migrations 001–005 to an empty database. It proved scoped World pinning, start/completion idempotency, immutable input/output objects, start/terminal journal events, tool/token/duration persistence, conflicting transition protection, and terminal immutability while retaining every earlier preservation/import/projection invariant.

Live evidence:

- Applied migration `005_agent_runs` to the retained Core database and recreated the router and Agent API healthy.
- Submitted an authenticated compatibility chat using correlation `m4a-live-agent-run-fixture`.
- The NDJSON contract remained `accepted`, bounded activity, then `complete`; the answer was exactly `M4A broker verified`.
- Core recorded one completed `investigator-chat` under `qwatch.agent.root-investigator@1`, logical tier Sol, requested/final model `gpt-5.6-sol`, medium effort, the active `qwatch.world.legacy-wrapped@1`, one thread, one turn, protected input/output objects, nonzero numeric token telemetry, and duration.
- The same correlation contains immutable `agent.run.started` and `agent.run.completed` events alongside the existing compatibility/shadow lineage.

## Known limitations

- M4A records parent/root fields but does not yet expose child spawn/message/steer/await/interrupt primitives or restore waiting tasks after restart; those are M4B gates.
- The model inventory is resolved at broker startup. An availability change requires broker restart and produces a new AgentRun selection; existing runs remain pinned.
- A process or Core failure after start but before terminal publication leaves an explicit running row. M4A fails the compatibility response rather than returning unrecorded output; automated waiting-work reconstruction arrives in M4B.
- Tool calls are lineage metadata inside AgentRuns. Native World-pinned ToolRuns and dynamic catalogs arrive in M5.

## Rollback

Restore the prior Agent API image/runtime binding (`qwatch.compat.legacy-codex-wrapper@1`) and point the active World back to its prior revision. Migration 005 is additive and does not change Convex or compatibility reads. Retain all AgentRun rows, immutable events, and protected objects for audit; they do not prevent the prior wrapper from operating.
