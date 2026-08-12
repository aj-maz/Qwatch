# Agent Broker operations

Stage 4A places every current model-backed compatibility path behind `kernel.agent-broker@1`. The broker starts the existing Codex App Server adapter, discovers the available model inventory with `model/list`, resolves the legacy Sol-medium selection, and refuses model work unless Core can first record a running AgentRun.

The implementation follows the official [Codex App Server protocol](https://developers.openai.com/codex/app-server/): turns receive explicit `model` and `effort` overrides, completed items supply bounded tool lineage, reroute notifications update the final resolved model, and token-usage notifications supply numeric telemetry. Existing prompts, response parsing, progress filtering, one-shot thread recovery, and compaction behavior remain in the adapter.

## Durable records

Migration `005_agent_runs` adds `qwatch_core.agent_runs`. A running row pins:

- AgentRun, parent/root, correlation, task, and profile identities;
- logical model tier, requested/resolved model, and reasoning effort;
- the most-specific active World available for the run/DAO/case scope, falling back to installation;
- a protected content-addressed input object and start time.

Completion adds thread and turn IDs, a protected output or sanitized error object, bounded tool metadata, numeric token telemetry, wall duration, terminal status, and completion time. Tool arguments, results, command text/output, and raw runtime error messages are not stored in the row. Start and terminal transitions also append immutable `agent.run.started` and `agent.run.<status>` events. Terminal rows cannot be updated or deleted.

## Inspect

Use a correlation ID from the World Router to inspect a run without reading protected object contents:

~~~sql
SELECT agent_run_id,status,task_kind,profile_version,model_tier,
       requested_model,resolved_model,reasoning_effort,world_revision_id,
       scope_kind,scope_id,thread_id,turn_ids,tool_lineage,token_usage,duration_ms
FROM qwatch_core.agent_runs
WHERE correlation_id = '<correlation-id>'
ORDER BY started_at;
~~~

Verify immutable lifecycle events:

~~~sql
SELECT event_type,global_sequence,scope_sequence,world_revision_id,payload_object_id
FROM qwatch_core.events
WHERE correlation_id = '<correlation-id>'
  AND event_type LIKE 'agent.run.%'
ORDER BY global_sequence;
~~~

An unexpectedly old `running` row means the model call or completion publication was interrupted. Stage 4A intentionally does not guess a terminal result. Inspect service logs and the referenced thread; restart reconstruction of waiting work is delivered in M4B.

## Failure and rollback

Core start persistence is fail-closed: the model is not invoked if its pinned envelope cannot be stored. If Core completion persistence fails after the model finishes, the compatibility request fails instead of returning an unrecorded answer; the running row and immutable start event remain available for recovery.

Rollback by restoring the prior Agent API image (the `qwatch.compat.legacy-codex-wrapper@1` binding) and switching the active World pointer back to the previous revision. Migration 005 is additive. Retain AgentRun rows, events, and objects; do not delete them. The old wrapper can run without consulting the new table.
