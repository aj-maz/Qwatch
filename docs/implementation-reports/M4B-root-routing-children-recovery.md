# M4B — Root routing, children, and recovery

## Scope

This milestone completes the Stage 4 Agent Broker: it materializes every default agent profile, keeps the compatibility root explicitly on Sol medium, adds typed child coordination across Luna, Terra, and Sol, and reconstructs nonterminal work from Core after an Agent API restart. Existing prompts, parsers, HTTP shapes, one-shot thread recovery, and conversation compaction remain unchanged.

## Implementation

- Added one canonical catalog of all 13 Section 15 profiles, including logical model tier, permitted effort, lifetime, purpose, and bindings for the seven compatibility prompts.
- Bootstrapped those profiles as immutable `agent-profile` catalog versions and content-addressed manifests in Core.
- Generalized startup model discovery so delegated tasks resolve their profile's Luna, Terra, or Sol tier with an explicitly permitted effort; the logical root still resolves Sol medium.
- Added validated `spawn`, batch spawn, inspect, await, message, steer, and interrupt primitives. Child envelopes require exact parent/root AgentRun lineage, profile version, objective, workspace mode, and optional evidence/success/result contracts.
- Added generic profile-driven App Server tasks plus native `turn/steer` and `turn/interrupt` delivery.
- Added migration `006_agent_run_recovery`: running rows can receive bounded thread/turn/tool/token checkpoints while identity and World/model/profile pinning remain immutable. Terminal rows remain immutable.
- Journaled coordination signals before delivery and exposed authenticated recoverable AgentRun reads at the Core boundary.
- Reconstructed running rows as `waiting_recovery` envelopes during broker startup. Recovery is explicit and never invents a terminal result.
- Removed the router/agent startup cycle: World Router liveness permits migration/bootstrap first, Agent API waits on it, and public readiness separately probes the Agent Broker.

## Test evidence

Focused Agent API gate: 44 passed, 0 failed. The fixture root launched:

- `qwatch.agent.replay-worker@1` on Luna low;
- `qwatch.agent.capability-builder@1` on Terra high; and
- `qwatch.agent.adversarial-reviewer@1` on Sol xhigh.

The fixture verifies durable starts/checkpoints/completions, profile/task validation, active message/steer/interrupt delivery, persisted signals, and restart reconstruction. Retained recovery and compaction tests prove one-shot context recovery, no retry for unrelated failures, bounded durable continuity, and configured compaction limits.

Focused Core/profile gate: 8 passed, 0 failed. Full Core gate: 15 passed, 0 failed, with one host run skip for the separately exercised PostgreSQL adapter.

Fresh PostgreSQL gate: 1 passed, 0 failed after applying migrations 001–006 to an empty isolated database. It proved running checkpoint transitions, authenticated recovery-envelope reconstruction, persisted coordination signals, terminal completion, terminal immutability, and every earlier object/catalog/World/import/projection invariant. The isolated test database was removed afterward.

Full retained compatibility gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite production build: passed.
- Migration/replay baseline: 14 passed, 0 failed.
- Core plane: 15 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run and passed separately against the fresh database.
- Agent API: 44 passed, 0 failed.
- DAO orchestrator: 38 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

Live evidence:

- Rebuilt the World Router and Agent API images and performed a router-first rolling update without deleting volumes.
- Applied `006_agent_run_recovery` to the retained Core database.
- Materialized exactly 13 active agent-profile versions with all Section 15 logical IDs.
- Agent Broker startup found no stranded running work; the retained M4A run remains completed.
- Public `/health/ready` returned 200 with `qwatch.world.legacy-wrapped@1`, `mirrorHealthy: true`, and `agentBrokerReady: true`.

## Known limitations

- M4B exposes coordination inside Agent Broker, not as a public compatibility route or Agent-facing World tool. World-pinned dynamic tool exposure is M5.
- A reconstructed envelope is intentionally `waiting_recovery`; it is not silently re-run because replaying a possibly completed external action without workflow policy could duplicate effects. M8 adds generic workflow retry and fencing.
- Signal content is stored as a protected content-addressed object and referenced by immutable events. Operators should still avoid placing credentials in coordination messages.
- Model inventory is discovered at broker startup. A profile whose logical tier is absent fails closed at spawn; it is never silently rerouted to another tier.

## Rollback

Restore the M4A Agent API and World Router images and recreate those two services. Migration 006 and the profile catalog are additive and do not alter Convex or compatibility reads. Retain AgentRun checkpoints, signal events, profile manifests, and protected objects as audit evidence. M4A ignores recovery fields and can continue using the same active World.
