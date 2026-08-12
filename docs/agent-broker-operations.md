# Agent Broker operations

Stage 4 places every current model-backed compatibility path behind `kernel.agent-broker@1`. The broker starts the existing Codex App Server adapter, discovers the available model inventory with `model/list`, resolves the root explicitly as Sol medium, and refuses model work unless Core can first record a running AgentRun.

The implementation follows the official [Codex App Server protocol](https://developers.openai.com/codex/app-server/): turns receive explicit `model` and `effort` overrides, completed items supply bounded tool lineage, reroute notifications update the final resolved model, and token-usage notifications supply numeric telemetry. Existing prompts, response parsing, progress filtering, one-shot thread recovery, and compaction behavior remain in the adapter.

## Durable records

Migrations `005_agent_runs` and `006_agent_run_recovery` add the AgentRun ledger and recoverable running checkpoints. A running row pins:

- AgentRun, parent/root, correlation, task, and profile identities;
- logical model tier, requested/resolved model, and reasoning effort;
- the most-specific active World available for the run/DAO/case scope, falling back to installation;
- a protected content-addressed input object and start time.

After App Server returns thread and turn identities, the broker publishes a checkpoint containing the current resolved model, bounded tool lineage, and numeric token telemetry. Checkpoints may update only recovery fields while status is `running`; identity, profile, World, scope, input, model request, and effort stay immutable. Completion adds a protected output or sanitized error object, wall duration, terminal status, and completion time. Tool arguments, results, command text/output, and raw runtime error messages are not stored in the row. Start, checkpoint, signal, and terminal transitions append immutable events. Terminal rows cannot be updated or deleted.

## Profiles and child coordination

The router materializes all 13 profiles from specification Section 15 as immutable `agent-profile` catalog versions. Each profile pins its logical tier, allowed effort, lifetime, purpose, and—where applicable—the preserved compatibility prompt binding.

The broker exposes typed in-process primitives:

- `spawn(task)` / `spawnMany(tasks)` validate parent/root lineage, an exact profile version, objective, workspace mode, and a profile-supported effort before selecting the matching discovered model tier.
- `inspect(taskId)` returns bounded state without protected input or output content.
- `await(taskId)` joins a live child or returns the durable envelope for a reconstructed waiting task.
- `message(taskId, text)` and `steer(taskId, text)` persist a signal before steering the active App Server turn.
- `interrupt(taskId)` persists the interrupt before sending it to the active turn.

Coordination is deliberately internal to Agent Broker in M4B; it is not a new public compatibility HTTP surface. M5 exposes World-pinned cognitive capabilities through the tool gateway.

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

An unexpectedly old `running` row means the model call or completion publication was interrupted. On startup, Agent Broker reads authenticated recovery envelopes from Core and reconstructs them as `waiting_recovery` tasks with their pinned World/profile/model/effort, protected-input resolution, thread, turns, and parent/root lineage. It never guesses a terminal result. An operator or parent may inspect/await the envelope, persist a new signal, or start an explicit successor/retry according to the workflow policy.

Inspect recoverable rows:

~~~sql
SELECT agent_run_id,parent_agent_run_id,root_agent_run_id,profile_version,
       resolved_model,reasoning_effort,world_revision_id,thread_id,turn_ids,
       checkpointed_at
FROM qwatch_core.agent_runs
WHERE status = 'running'
ORDER BY started_at;
~~~

The existing one-shot persisted-thread recovery remains separate: a recoverable context-exhaustion error starts one fresh thread and retries once. Durable conversation compaction retains its existing bounds and profile.

## Failure and rollback

Core start persistence is fail-closed: the model is not invoked if its pinned envelope cannot be stored. If Core completion persistence fails after the model finishes, the compatibility request fails instead of returning an unrecorded answer; the running row and immutable start event remain available for recovery.

Rollback by restoring the prior Agent API image (the `qwatch.compat.legacy-codex-wrapper@1` binding) and switching the active World pointer back to the previous revision. Migrations 005 and 006 are additive. Retain AgentRun rows, profile manifests, events, and objects; do not delete them. The old wrapper can run without consulting the new records.
