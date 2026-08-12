# Qwatch Capability OS transformation specification

Status: proposed  
Target: reproduce the current Qwatch product inside the self-evolving architecture  
Baseline repository: the current Qwatch workspace as of 2026-08-12  
Compatibility World: qwatch.world.legacy-compatible@1

## 1. Purpose

This specification defines:

1. The exact observable behavior the new system must preserve.
2. The target runtime contracts for Worlds, capabilities, datasets, agents, runs, and deployments.
3. The complete bootstrap capability catalog required to reproduce the current product.
4. How Sol, Terra, and Luna agents behave inside that system.
5. How Sol creates new capabilities, tables, migrations, images, and services.
6. The exact, reversible sequence for transforming the current repository.
7. The conformance gates that must pass before the old runtime is retired.

This is a transformation specification, not an implementation plan disguised as a rewrite. The current application remains usable throughout the migration. Each cutover changes a versioned World binding and has a pointer-based rollback.

The intended result is:

> Qwatch begins with every behavior the current product already has, expressed as immutable Capability Cells. Its logical root is Sol at medium reasoning effort. That root can delegate to heterogeneous subagents and can create new containerized capabilities and data epochs during an investigation, while the preservation kernel keeps every prior World recoverable.

## 2. Scope

### 2.1 In scope

- GitHub organization and repository onboarding.
- DAO workspaces and evidence-source management.
- The current eight-phase repository and on-chain baseline.
- Multi-repository commit pinning.
- Deterministic and semantically enriched knowledge graphs.
- Manifest 1.3.0, report, diff, and monitoring-plan generation.
- Persistent DAO chat, graph questions, context compaction, and thread recovery.
- The exact current 14-tool investigator interface.
- RPC secret ingress, provider registration, discovery, status, and forgetting.
- Tally proposal retrieval and on-chain verification.
- Generated dashboards, feedback, administrator input, learning proposals, and approved DAO learnings.
- Current React behavior and reactive read contracts.
- Root Sol-medium orchestration and heterogeneous subagents.
- Rootless Docker capability creation, arbitrary capability databases, migrations, and scoped World activation.
- Import and preservation of all current Convex records and filesystem artifacts.

### 2.2 Deliberately deferred

The following are future default capabilities, not parity requirements for the first cutover:

- Continuous token-transfer ingestion.
- Vote-delegation and voting-power ingestion.
- Telegram or Discord signal ingestion.
- Scheduled security-maintenance workflows beyond existing run polling.
- Notifications or external action execution.
- Transaction signing, transaction broadcasting, protocol pausing, or treasury actions.
- Multi-user authentication and authorization beyond the current ChatGPT-authenticated local administrator.

The architecture in this specification provides the event, dataset, agent, and deployment primitives those capabilities will use later.

## 3. Normative language and compatibility rule

The words MUST, MUST NOT, SHOULD, SHOULD NOT, and MAY are normative.

Compatibility means preserving the current documented and observable product contract. It does not require preserving implementation accidents that conflict with immutable history. Those accidents are represented through the compatibility projection while the native record is corrected.

Examples:

- The current graph-rebuild endpoint continues to work, but internally it creates a new immutable graph/manifest epoch rather than deleting the old manifest.
- Existing artifact hashes remain readable exactly as recorded, but new artifacts have separate semantic-content and blob-byte hashes.
- The current React client can continue reading Convex-shaped records, but those records become a projection of the Core event and object stores.
- Existing tool names remain available as aliases, but they resolve through a World-scoped catalog instead of a static switch.

## 4. Current compatibility baseline

The existing product has five behavior planes:

1. DAO and evidence-source onboarding.
2. Durable repository/on-chain bootstrap analysis.
3. Persistent investigator chat and knowledge-graph questions.
4. Generated dashboards and administrator feedback/learning.
5. RPC/provider resources and immutable successor investigations.

The canonical current phase order is:

~~~text
intake
graph
extraction
resolution
matching
facts
interpretation
assembly
~~~

This order is defined in dao-orchestrator/src/lib.mjs, duplicated in convex/daoRuns.ts, represented by convex/schema.ts, and explicitly asserted by dao-orchestrator/test/lib.test.mjs. Graph-before-extraction is therefore a parity requirement.

The current persistent domains are:

- 22 logical Convex tables backed by self-hosted Postgres.
- The analysis-data volume containing phase artifacts and graph-job cache.
- The repo-work volume containing cloned repositories, generated compiler artifacts, and compile cache.
- The codex-home volume containing ChatGPT/Codex credentials and state.

Application code does not use Convex's internal Postgres layout as an API. Migration MUST use logical Convex export/import data and MUST preserve each document's identifier and creation time.

## 5. Architectural thesis

A Qwatch World is an immutable lockfile over:

- Agent profiles.
- Model and reasoning selections.
- Capability versions.
- Tool schemas.
- Workflow definitions.
- OCI image digests.
- Service deployments.
- Dataset versions and physical bindings.
- Resource bindings.
- Event subscriptions and schedules.
- Compatibility projections.

The system has two generic fabrics over a small preservation kernel:

1. A cognitive fabric for Codex agents and subagents.
2. A rootless execution fabric for arbitrary agent-created containers and databases.

DAO-specific behavior is not compiled into the kernel.

~~~mermaid
flowchart TB
    INPUT["User request, API command, run event, or agent result"]
    ROOT["Logical root agent: Sol / medium"]

    subgraph COGNITION["Cognitive fabric"]
        BROKER["Agent Broker"]
        ROUTER["Versioned cognitive router"]
        CHILDREN["Sol, Terra, and Luna subagents"]
        AGENTGRAPH["Durable agent-run graph"]
    end

    subgraph CORE["Preservation kernel"]
        JOURNAL["Append-only event journal"]
        OBJECTS["Immutable object store"]
        CATALOG["Capability and dataset catalog"]
        WORLDS["System Revisions"]
        RUNS["Generic durable run engine"]
        BINDINGS["Active-world router"]
        RECOVERY["Snapshot and recovery anchor"]
    end

    subgraph FABRIC["Agent-owned rootless Docker universe"]
        WORKSPACES["Isolated workspaces"]
        BUILDER["Rootless OCI builder"]
        STACKS["Capability Compose projects"]
        DATA["Capability databases and volumes"]
    end

    INPUT --> ROOT
    ROOT <--> BROKER
    BROKER <--> ROUTER
    ROUTER --> CHILDREN
    CHILDREN --> AGENTGRAPH
    AGENTGRAPH --> ROOT

    COGNITION <--> CORE
    ROOT --> WORKSPACES
    WORKSPACES --> BUILDER --> STACKS
    STACKS <--> DATA
    FABRIC <--> CORE
~~~

## 6. Runtime topology

### 6.1 Core Plane

The Core Plane runs under an unprivileged qwatch-core operating-system user and a Core-owned rootless Docker daemon or equivalent operator-controlled daemon.

It contains:

- World Catalog.
- Content-addressed object store.
- Append-only event journal.
- Generic Run Engine.
- Agent Broker and Codex App Server control.
- World Tool Gateway.
- Resource Broker.
- Active-world/API router.
- Compatibility projection workers.
- Core Postgres.
- Protected OCI registry.
- Snapshot and off-host backup writer.
- Current React application during compatibility.

Sol MUST NOT receive the Core Docker socket, Core database credentials, registry deletion authority, backup credentials, or writable Core storage.

### 6.2 Fabric Plane

The Fabric Plane runs under a separate unprivileged qwatch-fabric user with its own rootless Docker daemon, data root, socket, image store, networks, volumes, and subordinate UID/GID range.

Sol receives full control of the Fabric daemon. It MAY:

- Write arbitrary Dockerfiles.
- Pull compatible userspace images.
- Install dependencies.
- Build and publish images.
- Create arbitrary Compose projects.
- Create networks and volumes.
- Start databases, indexers, workers, web services, and research containers.
- Run several candidate Worlds concurrently.
- Replace any Fabric capability or workbench.
- Destroy and reconstruct its Fabric resources.

It MUST NOT receive:

- The rootful or Core Docker socket.
- Arbitrary host bind mounts.
- Host PID or device access.
- The host firewall.
- Core volumes or backup storage.

The permanent boundary is a recoverability boundary, not a capability allowlist.

### 6.3 Cross-plane communication

Core and Fabric do not share Docker networks or volumes. Communication crosses explicit interfaces:

- Fabric Gateway: commands, deployment state, and service registration.
- Event API: append and consume scoped events.
- Object API: read immutable inputs and publish immutable outputs.
- Dataset API: resolve logical dataset bindings and register new epochs.
- Resource Broker: obtain scoped runtime resource handles.
- Telemetry API: emit logs, metrics, traces, and Docker lifecycle events.
- World Router: route a logical capability interface to the deployment pinned by a World.

## 7. Boot and recovery behavior

The system MUST boot in this order:

1. Start Core storage and verify the event journal and active-World pointer.
2. Load the active World and verify every referenced manifest, schema, and object exists.
3. Start the protected registry, Resource Broker, World Router, and compatibility projections.
4. Start the Agent Broker and Codex App Server.
5. Call model discovery and resolve logical model tiers and supported reasoning efforts.
6. Verify ChatGPT authentication. Model-dependent work remains queued, not failed, while authentication is absent.
7. Ask the Fabric reconciler to materialize the active World's declared deployments.
8. Wait for required capability services and tool catalogs to become ready.
9. Resume stale/interrupted work before leasing new queued work.
10. Mark the public API ready.

The API MUST distinguish liveness from readiness.

Readiness for model-dependent work requires:

- Core storage available.
- Active World valid.
- Agent Broker connected.
- Required model available.
- ChatGPT account authenticated.
- World Tool Gateway compiled.
- Required Fabric services healthy.

If the Fabric Plane is completely lost, Core MUST be able to:

1. Recreate the rootless Fabric data root.
2. Pull declared images by digest.
3. Recreate Compose projects.
4. Restore registered durable dataset snapshots.
5. Replay source events after the snapshot watermark.
6. Restore the last active World without changing its identity.

## 8. Core records

### 8.1 Immutable object

~~~text
ObjectVersion
  objectId
  mediaType
  byteHash
  semanticHash optional
  size
  createdAt
  createdByRunId
  provenance
  storageLocations
~~~

Objects are immutable. A logical name points to an ObjectVersion through a run or World binding.

### 8.2 Capability version

~~~text
CapabilityVersion
  capabilityId
  version
  parentVersions
  lifecycleState
  manifestObjectId
  sourceObjectIds
  imageDigests
  stackSpecObjectId
  providedInterfaces
  consumedInterfaces
  eventSubscriptions
  emittedEvents
  datasetInputs
  datasetOutputs
  resourceRequirements
  agentProfiles
  tests
  createdByAgentRunId
  createdAt
~~~

Lifecycle states are:

~~~text
draft -> built -> published -> staged -> active
                     \-> rejected
active -> superseded
~~~

Published versions MUST never change. A correction creates a successor version.

Each use also contributes to an append-only experience record:

~~~text
CapabilityExperience
  capabilityVersion
  taskShape
  invokingWorldRevision
  invokingAgentRun
  resultStatus
  evidenceGained
  datasetsProduced
  runtimeTelemetry
  observedLimitations
  failureOrCounterexampleObjects
  supersedingCapabilityVersion optional
~~~

The creator agent may propose an interpretation of this experience, but it cannot rewrite the underlying run, output, or telemetry.

### 8.3 System Revision

~~~text
WorldRevision
  worldRevisionId
  parentWorldRevisionId
  scope
  rootAgentProfileVersion
  cognitiveRouterVersion
  capabilityBindings
  workflowBindings
  toolCatalogVersion
  imageDigests
  deploymentBindings
  datasetBindings
  resourceBindings
  schedules
  subscriptions
  compatibilityBindings
  createdByAgentRunId
  createdAt
~~~

Supported scopes are:

- installation
- DAO
- case
- run

Resolution applies the most specific compatible scope over its parents.

### 8.4 Dataset version

~~~text
DatasetVersion
  datasetId
  epoch
  schemaVersion
  schemaObjectId
  physicalBinding
  inputDatasetVersions
  transformCapabilityVersion
  transformRunId
  sourceWatermark
  rowOrObjectCount
  contentSummary
  createdAt
~~~

A logical dataset MAY move between Postgres, ClickHouse, a graph database, Parquet, or another agent-created store. Consumers resolve it through the World binding rather than hardcoding a physical table.

### 8.5 Generic runs

~~~text
WorkflowRun
  runId
  workflowVersion
  worldRevisionId
  scope
  objectiveObjectId
  parentRunId
  status
  inputBindings
  outputBindings
  createdAt
  startedAt
  completedAt

StepRun
  stepRunId
  runId
  stepKey
  capabilityVersion
  imageDigest
  inputObjectIds
  inputHash
  outputObjectIds
  attempt
  status
  leaseOwner
  leaseExpiresAt
  errorObjectId

CapabilityRun
  capabilityRunId
  invokingRunId
  invokingAgentRunId
  capabilityVersion
  toolAlias optional
  requestObjectId
  resultObjectId
  status
  timestamps
~~~

Run states are:

~~~text
queued
waiting_dependency
running
waiting_agent
waiting_input
completed
partial
failed
cancelled
~~~

Step states are:

~~~text
pending
ready
running
completed
skipped
failed
cancelled
~~~

Completed and skipped are both terminal checkpoint states.

### 8.6 Event envelope

~~~text
Event
  eventId
  eventType
  globalSequence
  scopeSequence
  occurredAt
  recordedAt
  worldRevisionId
  scope
  actor
  correlationId
  causationId
  payloadObjectId
  provenance
~~~

Every state transition is derived from or accompanied by an append-only event. Compatibility rows are projections, not the authoritative history.

## 9. Capability invocation behavior

For every capability call:

1. Resolve the caller's pinned World.
2. Resolve the logical interface or tool alias to one immutable capability version.
3. Validate input against that version's schema.
4. Create a CapabilityRun and append capability.run.requested.
5. Resolve input objects, datasets, resources, workspace, and deployment.
6. Execute in the capability's declared Fabric container or Core adapter.
7. Stream bounded progress events if the interface supports them.
8. Publish outputs as immutable objects or dataset epochs.
9. Validate the result schema and referenced object IDs.
10. Append capability.run.completed or capability.run.failed.
11. Return the standard result envelope.

The compatibility tool envelope remains:

~~~text
toolRunId
capability
status
startedAt
completedAt
result
~~~

The native envelope additionally records capability version, World, AgentRun, input objects, output objects, and deployment digest.

An active AgentRun never sees its tool catalog mutate. A new capability becomes visible by:

- Starting a child AgentRun pinned to a run-local successor World; or
- Explicitly rebasing the parent at a durable checkpoint.

## 10. Agent behavior

### 10.1 Logical root

The default logical root profile is:

~~~text
qwatch.agent.root-investigator@1
model tier: Sol
reasoning effort: medium
lifetime: persistent logical actor
workspace: Fabric workbench
Core access: scoped tools and immutable data APIs
Fabric access: full Fabric Docker API
~~~

The root owns:

- The active objective and case state.
- Task decomposition.
- Agent and capability selection.
- Contradiction detection.
- Synthesis.
- Scoped World composition and activation.
- Deciding whether missing knowledge requires a new capability.

The root is not one infinitely growing Codex thread. It rotates thread epochs and reconstructs itself from durable World, case, memory, and agent-run state.

### 10.2 Model routing

Model tier and reasoning effort are independent axes.

| Task shape | Bootstrap choice |
| --- | --- |
| Root supervision and normal synthesis | Sol medium |
| Clear repetitive extraction or known-pattern scan | Luna low |
| Large bounded reconciliation or replay shard | Luna medium/high |
| Broad research or well-specified construction | Terra medium |
| Difficult decoder, integration, or migration | Terra high/xhigh |
| Ambiguous security investigation | Sol high |
| Independent adversarial falsification | Sol xhigh |
| Irreducible high-value systemic problem | Sol max |

There is no mandatory cheap-first escalation ladder. High novelty or consequence can route directly to Sol high, xhigh, or max.

For parity, the immutable legacy analysis profiles initially use Sol medium and the current prompts. Heterogeneous routing is enabled for:

- Root-led investigations.
- Capability construction.
- Replay and comparison.
- Independent review.
- Future successor versions of current semantic jobs.

The legacy-compatible World remains available for exact regression comparison.

### 10.3 Agent task

~~~text
AgentTask
  taskId
  parentAgentRunId
  objective
  reasonForDelegation
  worldRevisionId
  evidenceSnapshot
  contextReferences
  hypotheses
  nonGoals
  agentProfileVersion
  requestedModelTier
  requestedReasoningEffort
  workspaceMode
  writeScope
  childSpawningAllowed
  successConditions
  resultSchema
~~~

### 10.4 Agent run and result

Every AgentRun records:

- Parent/root AgentRun.
- Resolved model ID and logical model tier.
- Reasoning effort.
- Agent profile version.
- World Revision.
- Workspace revision.
- Input and output object references.
- Tool and capability calls.
- Messages and steering.
- Token and duration telemetry.
- Completion, interruption, failure, or escalation.

Subagents return typed claims, evidence, contradictions, artifacts, created capabilities or datasets, unresolved questions, and suggested tasks. Prose alone is not a complete result when the task contract requires structured output.

### 10.5 Agent coordination tools

The cognitive fabric exposes:

~~~text
agent.spawn
agent.spawnMany
agent.inspect
agent.message
agent.followUp
agent.steer
agent.await
agent.interrupt
agent.escalate
agent.synthesize
~~~

Writing agents receive isolated content-addressed workspaces and candidate dataset epochs. They do not concurrently mutate one shared checkout or table.

## 11. Self-extension behavior

When the root discovers a capability gap, it behaves as follows:

1. Search the capability catalog and experience records for an existing solution.
2. Inspect the active World, datasets, resources, and deployments.
3. Fork a run-local World.
4. Create a typed capability objective and threat/semantic assumptions.
5. Spawn design, construction, replay, and independent-review branches appropriate to the problem.
6. Create or fork a Capability Cell.
7. Create required schema and dataset epochs through Data Evolver.
8. Build OCI images through Container Foundry.
9. Start candidate services in a separate Compose project.
10. Backfill required retained evidence to a declared watermark.
11. Run replay, comparison, and falsification tasks.
12. Publish the capability version and candidate datasets.
13. Bind them into the run-local World.
14. Start a child AgentRun in that World and use the capability immediately.
15. Record experience, limitations, failures, and counterexamples.
16. Optionally promote the exact version to case, DAO, or installation scope.

No administrator approval is required for monitoring-only run-local, case, DAO, or installation capability activation in this specification.

Raw Docker remains an escape hatch. Resources created outside the semantic Foundry API are labeled scratch. Sol MAY adopt a useful scratch resource into a formal Capability Cell later.

## 12. Data evolution behavior

Sol may create arbitrary tables and databases inside the Fabric Plane.

Formal data evolution uses this sequence:

1. Define a new logical dataset or fork an existing one.
2. Publish its schema as an immutable object.
3. Allocate a new physical binding and epoch.
4. Run an immutable migration/backfill capability from pinned input versions.
5. Record the transform image, code, inputs, parameters, and source watermark.
6. Validate row/object counts and declared invariants.
7. Bind the new epoch in a candidate World.
8. Switch consumers atomically by activating that World.

There are no destructive reverse migrations. Rollback rebinds the previous dataset epoch.

Scratch databases and volumes can be freely destroyed. Durable capability volumes must be registered with dataset identity, snapshot method, lineage, and restore instructions. Protected snapshots live outside the Fabric daemon.

## 13. Bootstrap World capability catalog

This section is exhaustive for the first compatibility World. A Capability Cell can expose several related interfaces, but each interface is independently schema-versioned.

### 13.1 Kernel primitives

These are the small non-domain-specific preservation substrate. They are not replaceable by a normal active World because they are required to identify and recover that World.

| Primitive | Responsibility |
| --- | --- |
| kernel.object-store@1 | Put/get immutable blobs; retain byte and semantic hashes; verify stored bytes. |
| kernel.event-journal@1 | Append ordered events; expose correlation/causation queries; never edit past events. |
| kernel.catalog@1 | Store immutable capability, schema, workflow, agent-profile, image, and dataset versions. |
| kernel.world-store@1 | Create immutable World revisions and maintain atomic active pointers by scope. |
| kernel.binding-router@1 | Resolve interfaces, datasets, resources, and deployments for a pinned World. |
| kernel.run-engine@1 | Persist generic WorkflowRun, StepRun, CapabilityRun, leases, checkpoints, and cancellation. |
| kernel.scheduler@1 | Wake ready work, recover stale work, apply concurrency/backpressure, and honor schedules. |
| kernel.agent-broker@1 | Own Codex App Server processes, AgentRuns, model discovery, threads, turns, and subagent coordination. |
| kernel.resource-broker@1 | Resolve named resources and inject scoped runtime handles without baking secrets into artifacts. |
| kernel.fabric-reconciler@1 | Materialize declared Fabric deployments and reconstruct the active World after loss. |
| kernel.projection-engine@1 | Build compatibility/read projections from journal events and immutable objects. |
| kernel.telemetry-store@1 | Receive protected runtime, tool, model, build, and deployment telemetry. |
| kernel.recovery-anchor@1 | Boot the prior World, protect snapshots/backups, and perform pointer rollback. |

### 13.2 Default meta Capability Cells

These are ordinary versioned capabilities. Sol may create successors or replace them in a later World.

| Capability Cell | Interfaces exposed to the root |
| --- | --- |
| qwatch.meta.system-introspection@1 | system.describe, system.health, system.events, run.inspect, run.trace, deployment.inspect |
| qwatch.meta.world-studio@1 | world.inspect, world.diff, world.fork, world.compose, world.stage, world.activate, world.rollback |
| qwatch.meta.capability-studio@1 | capability.search, capability.inspect, capability.create, capability.fork, capability.build, capability.publish, capability.adoptScratch |
| qwatch.meta.workflow-composer@1 | workflow.inspect, workflow.create, workflow.validate, workflow.replay, workflow.bind |
| qwatch.meta.data-evolver@1 | dataset.inspect, dataset.query, dataset.create, dataset.fork, dataset.migrate, dataset.backfill, dataset.compare, dataset.bind |
| qwatch.meta.agent-fabric@1 | agent.spawn, agent.spawnMany, agent.inspect, agent.message, agent.followUp, agent.steer, agent.await, agent.interrupt, agent.escalate, agent.synthesize |
| qwatch.meta.container-foundry@1 | image.build, image.publish, container.runScratch, stack.stage, stack.inspect, service.logs, service.restart, volume.register |
| qwatch.meta.replay-lab@1 | replay.create, replay.shard, replay.compare, replay.counterexamples, replay.report |
| qwatch.meta.resource-manager@1 | resource.list, resource.inspect, resource.request, resource.bind, resource.release |
| qwatch.meta.coverage-explorer@1 | coverage.sources, coverage.datasets, coverage.capabilities, coverage.gaps, coverage.plan |
| qwatch.meta.experience-registry@1 | experience.search, experience.recordUse, experience.recordFailure, experience.recordCounterexample, experience.supersede |
| qwatch.cognition.bootstrap-router@1 | Seed task-shape/model/effort routing policy from Section 10.2; replaceable through successor versions. |
| qwatch.runtime.codex-app-server@1 | Codex App Server adapter used by Agent Broker for model discovery, threads, turns, interruption, and account state. |

### 13.3 Compatibility, projection, and UI cells

| Capability Cell | Current behavior reproduced |
| --- | --- |
| qwatch.compat.current-http-api@1 | All current Agent API paths, status codes, body shapes, and NDJSON chat stream. |
| qwatch.compat.current-convex-realtime@1 | Current reactive Convex query contracts used by React. |
| qwatch.compat.current-mcp-aliases@1 | The current 14 tool names and JSON schemas. |
| qwatch.compat.manifest-1_3@1 | Manifest 1.3.0 read/write compatibility. |
| qwatch.compat.graph-v1@1 | qwatch-knowledge-graph-v1 and graph-enrichment-v1 compatibility. |
| qwatch.compat.dashboard-v1@1 | qwatch-dashboard-v1 and current catalog compatibility. |
| qwatch.compat.legacy-capability-adapter@1 | Temporary adapter from World interfaces to the current orchestrator switch during extraction. |
| qwatch.compat.legacy-codex-wrapper@1 | Temporary rollback binding to the current Codex wrapper during Agent Broker cutover. |
| qwatch.ui.current-react-app@1 | Existing React/Vite application without a simultaneous product rewrite. |
| qwatch.ui.report-export@1 | Existing manifest, report, and diff download behavior. |
| qwatch.projection.legacy-convex@1 | Projects Core records into all legacy Convex-shaped documents during transition. |

### 13.4 Authentication and conversation cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.auth.codex-device-session@1 | auth.status, auth.startDeviceLogin, auth.cancelLogin, auth.logout |
| qwatch.conversation.registry@1 | Create/list/get general, DAO, run, graph, and dashboard-scoped conversations. |
| qwatch.conversation.message-log@1 | Append user/assistant messages and query legacy ordering/scope. |
| qwatch.conversation.continuity-compiler@1 | Build bounded durable summary plus recent-message continuity. |
| qwatch.conversation.compactor@1 | Compact after eight successful turns by default and rotate thread epoch. |
| qwatch.conversation.thread-recovery@1 | Replace missing/exhausted persisted threads exactly once with durable continuity. |
| qwatch.chat.investigator@1 | Run the current DAO/general chat behavior and preserve readable Markdown. |
| qwatch.chat.ndjson-stream@1 | Emit accepted, activity, complete, and error records in current order. |
| qwatch.chat.progress-sanitizer@1 | Expose readable bounded progress and suppress raw reasoning/command output. |
| qwatch.resource.rpc-secret-ingress@1 | Detect contextual RPC URLs, stage them, create opaque references, and persist redacted text. |
| qwatch.resource.rpc-output-redactor@1 | Remove exact endpoint values from activity, errors, titles, summaries, and replies. |

### 13.5 DAO, source, and run-lifecycle cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.dao.workspace-registry@1 | Create/get/list DAO workspaces and current active bindings. |
| qwatch.source.github-organization-discovery@1 | Validate organization URL, page public repositories, filter, role-score, cap at 50, and return discovery summary. |
| qwatch.source.repository-registry@1 | Upsert/enable repository evidence with role, provenance, and creator. |
| qwatch.run.input-snapshot@1 | Snapshot enabled evidence sources, primary source, roles, URLs, and workspace keys into a new run. |
| qwatch.run.bootstrap-create@1 | Create revision, parent linkage, queued status, step records, and sequence-zero event. |
| qwatch.run.repository-successor@1 | Add repository evidence and create an immutable successor over the full enabled source set. |
| qwatch.run.reverification-successor@1 | Create exact-source successor and reuse pinned intake/extraction objects. |
| qwatch.run.retry-from-checkpoint@1 | Create a new attempt over the same immutable run definition and reuse valid completed outputs. |
| qwatch.run.cancel@1 | Cancel active run and propagate interruption to agents, HTTP work, and Fabric containers. |
| qwatch.run.graph-rebuild@1 | Create an immutable graph/assembly derivation while projecting the newest result as current. |
| qwatch.run.context-read@1 | Return run, DAO, source, phase, event, artifact, manifest, chain, and provider context. |
| qwatch.artifact.register@1 | Register all artifacts, including manifest, diff, report, runner outputs, and graph jobs. |
| qwatch.artifact.read@1 | Read an artifact proven to belong to the selected run, with current size bounds. |

### 13.6 Repository evidence cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.repository.checkout-and-pin@1 | Clone/fetch up to 50 public GitHub repositories and resolve full commits. |
| qwatch.repository.workspace-layout@1 | Preserve primary repo and repositories/workspaceKey layout plus path containment. |
| qwatch.repository.profile@1 | Toolchains, compiler settings, networks, package/config/README, interesting files, and candidate sources. |
| qwatch.repository.deployment-extract@1 | Deterministic JSON/text address extraction and bounded fuzzy-source excerpts. |
| qwatch.repository.search@1 | Pinned multi-repository ripgrep with exact path/line/column and current bounds. |
| qwatch.repository.read@1 | Pinned exact line reads with symlink and path-escape rejection. |
| qwatch.repository.compile@1 | Foundry/Hardhat compilation, compiler overrides, primary-repository semantics, and compile cache. |
| qwatch.repository.fact-extract@1 | ABI functions, selectors, storage layouts, roles, inheritance, gating, semantic excerpts, and Slither linkage. |
| qwatch.repository.slither@1 | Bounded Slither execution and evidence-linked normalized results. |
| qwatch.repository.runner-stack@1 | Compatibility deployment packaging the existing runner implementation and all repository interfaces in the Fabric Plane. |

### 13.7 RPC, chain, contract, and governance cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.rpc.provider-registry@1 | Load environment/persisted providers, status, selection, health, precedence, and sanitized descriptions. |
| qwatch.rpc.private-register@1 | Consume opaque secret or fallback endpoint, validate chain, save, prefer, and return no secret. |
| qwatch.rpc.public-register@1 | Validate official-document candidate, reject private destinations, and store provenance. |
| qwatch.rpc.provider-forget@1 | Remove usable endpoint while retaining credential-free historical provenance. |
| qwatch.rpc.readonly-call@1 | Enforce the current read-only method allowlist, retries, pacing, cooldown, and failover. |
| qwatch.rpc.public-discovery-agent@1 | Search official chain documentation and try at most three candidates per missing chain. |
| qwatch.chain.snapshot@1 | Pin chain ID, block number, block hash, and sanitized provider provenance. |
| qwatch.contract.runtime-resolution@1 | Read bytecode and EIP-1967 implementation/admin/beacon state at the pinned block. |
| qwatch.governance.timelock-crawl@1 | Find timelocks and replay CallScheduled in bounded chunks to discover targets. |
| qwatch.contract.bytecode-match@1 | Compare compiled/on-chain bytecode with metadata, immutable, and library handling. |
| qwatch.contract.sourcify-lookup@1 | Best-effort verified metadata and historical compiler-setting evidence. |
| qwatch.governance.permission-replay@1 | owner call, role event replay, holder identity, and observed-block provenance. |
| qwatch.governance.tally-proposal-read@1 | Exact Tally URL parsing, bounded executable calls, and independent on-chain verification. |

The compatibility RPC allowlist is exactly:

1. eth_chainId
2. eth_blockNumber
3. eth_getBlockByNumber
4. eth_getBlockByHash
5. eth_getCode
6. eth_getStorageAt
7. eth_call
8. eth_getLogs
9. eth_getTransactionByHash
10. eth_getTransactionReceipt

### 13.8 Analysis and phase-composition cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.agent.legacy-structured-worker@1 | Current stateless structured analysis prompt and strict JSON result behavior. |
| qwatch.analysis.intake-interpretation@1 | Summarize deterministic profile, network hints, source ranking, and warnings. |
| qwatch.analysis.repository-route@1 | Repository classification, fuzzy address candidates, and proposed execution route. |
| qwatch.analysis.route-gate@1 | Force deterministic trust gates when address claims exist; skip deployment work when none exist. |
| qwatch.analysis.fact-compose@1 | Join repository facts, on-chain permission replay, bytecode-only selectors, and call edges. |
| qwatch.analysis.semantic-annotations@1 | Existing-ID-only criticality, blast radius, roles, governance summary, recommendations, confidence/basis validation. |
| qwatch.phase.intake@1 | Compose checkout, profile, intake interpretation, source pin publication, and repo-profile-v2. |
| qwatch.phase.graph@1 | Compose deterministic graph, jobs, semantic enrichment, merge, and snapshot publication. |
| qwatch.phase.extraction@1 | Compose deterministic extraction, semantic route, gate, optional public RPC discovery, and address-candidates-v1. |
| qwatch.phase.resolution@1 | Compose chain snapshots, proxy resolution, timelock crawl, partial warnings, and onchain-resolution-v1. |
| qwatch.phase.matching@1 | Compose compile, bytecode match, Sourcify fallback, historical variants, and bytecode-matches-v1. |
| qwatch.phase.facts@1 | Compose repository facts, permission replay, call graph, and dao-facts-v1. |
| qwatch.phase.interpretation@1 | Compose bounded semantic annotations and annotations artifact. |
| qwatch.phase.assembly@1 | Compose manifest, diff, report, monitoring plan, validation, registration, and completion. |
| qwatch.workflow.legacy-bootstrap@1 | Exact eight-step recipe and current skip/checkpoint behavior as corrected by immutable StepRuns. |

### 13.9 Knowledge graph cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.graph.deterministic-seed@1 | Build protocol/repository/source/package/contract/function/role/inheritance/authorization/finding graph. |
| qwatch.graph.partition-planner@1 | Create content-addressed repository-revision and protocol-integration jobs. |
| qwatch.graph.semantic-enrichment@1 | Run current bounded patch prompt and preserve explicit uncertainty. |
| qwatch.graph.job-cache@1 | Resolve/publish job output by exact input hash. |
| qwatch.graph.merge-validate@1 | Reject dangling/unsupported claims, merge patches, normalize evidence and uncertainty. |
| qwatch.graph.snapshot-writer@1 | Write building snapshot datasets in bounded batches. |
| qwatch.graph.atomic-publisher@1 | Publish completed snapshot and enforce revision/stage monotonicity. |
| qwatch.graph.query@1 | Current bounded tool query over nodes and relations. |
| qwatch.graph.explorer@1 | Current reactive explorer seed/neighbor query and truncation behavior. |
| qwatch.graph.question-agent@1 | Require exact graph keys, filter returned keys, persist answer, and return supporting subgraph. |

Compatibility graph reads retain:

- Full snapshot read caps of 3,000 nodes, 6,000 edges, and 1,000 uncertainties.
- Explorer bounds of 10-120 nodes and 10-300 edges.
- At most 32 initial matching seeds.
- Explicit totals and truncation flags.

### 13.10 Manifest, report, and monitoring cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.manifest.assemble-1_3@1 | Assemble the current manifest structure from pinned phase objects. |
| qwatch.manifest.validate-1_3@1 | Validate IDs, addresses, verification states, references, and confidence/basis pairs. |
| qwatch.manifest.diff@1 | Current five material-change types and baseline compatibility rule. |
| qwatch.report.bootstrap-markdown@1 | Current human-readable DAO bootstrap report. |
| qwatch.monitoring-plan.derive@1 | Role/ownership/upgrade event watches, high-value selectors, refresh triggers, and recommendations. |
| qwatch.manifest.atomic-publisher@1 | Publish manifest/report/diff and monotonically promote newest eligible DAO revision. |

The compatibility diff kinds are exactly:

- contract_added
- contract_removed
- implementation_changed
- role_holder_added
- role_holder_removed

The compatibility monitoring plan watches RoleGranted, RoleRevoked, OwnershipTransferred, and Upgraded on resolved contracts and includes unique high-value selectors.

The monitoring plan remains an output artifact. No live monitor consumes it in the compatibility World.

### 13.11 Dashboard, feedback, input, and learning cells

| Capability Cell | Interfaces and behavior |
| --- | --- |
| qwatch.dashboard.catalog@1 | Current five components, five datasets, and seven feedback definitions. |
| qwatch.agent.dashboard-composer@1 | Current constrained dashboard prompt and persistent dashboard thread. |
| qwatch.dashboard.spec-validator@1 | Catalog/schema match, component/dataset compatibility, layouts, targets, interactions, and at most eight requests. |
| qwatch.dashboard.dataset-hydrator@1 | Attention, changes, authority, verification, and open-input datasets from immutable manifest plus current admin state. |
| qwatch.dashboard.persist@1 | Append new dashboard versions and expose the newest for a run. |
| qwatch.admin.input-request@1 | Create, answer, expire, and dismiss evidence-linked questions. |
| qwatch.agent.feedback-interpreter@1 | Extract only fields allowed by the selected feedback schema. |
| qwatch.feedback.validate@1 | Validate capability, target kind, input schema, and evidence references. |
| qwatch.feedback.append@1 | Append administrator feedback and update derived attention state. |
| qwatch.learning.proposal-generator@1 | Convert eligible feedback into pending DAO-learning proposals. |
| qwatch.learning.review@1 | Approve or reject without erasing history. |
| qwatch.learning.active-dao-memory@1 | Activate approved memory/preferences/policy/identity/playbook data only. |

The seven feedback capabilities remain separately addressable immutable interfaces:

1. attention.acknowledge@1
2. attention.mark_expected@1
3. attention.change_priority@1
4. attention.resolve@1
5. entity.identify_wallet@1
6. change.classify@1
7. dashboard.block_preference@1

## 14. Current investigator tool aliases

The World Tool Gateway MUST expose the exact current names and schemas in the compatibility World.

| Current alias | Native capability binding |
| --- | --- |
| run_get_context | qwatch.run.context-read@1 |
| rpc_provider_status | qwatch.rpc.provider-registry@1 / status |
| rpc_provider_register | qwatch.rpc.private-register@1 |
| rpc_provider_register_public | qwatch.rpc.public-register@1 |
| rpc_provider_forget | qwatch.rpc.provider-forget@1 |
| governance_proposal_read | qwatch.governance.tally-proposal-read@1 |
| repository_search | qwatch.repository.search@1 |
| repository_read | qwatch.repository.read@1 |
| artifact_read | qwatch.artifact.read@1 |
| evidence_repository_add | qwatch.run.repository-successor@1 |
| investigation_reverify | qwatch.run.reverification-successor@1 |
| knowledge_graph_query | qwatch.graph.query@1 |
| build_compile | qwatch.repository.compile@1 |
| analysis_slither | qwatch.repository.slither@1 |

Internal legacy aliases are also registered, but not exposed to normal investigator profiles:

- workspace_intake
- deployment_extract
- repository_facts

Repository and commit values supplied by a model MUST be ignored for repository operations. The selected run's immutable evidence bindings are authoritative.

## 15. Default agent profiles

| Profile | Initial model/effort | Lifetime | Purpose |
| --- | --- | --- | --- |
| qwatch.agent.root-investigator@1 | Sol medium | Logical persistent | General and DAO root coordination, chat, synthesis, self-extension. |
| qwatch.agent.legacy-structured-worker@1 | Sol medium | Ephemeral | Current intake, extraction, interpretation, and graph JSON jobs. |
| qwatch.agent.rpc-discovery@1 | Sol medium | Ephemeral | Current official-document RPC discovery flow. |
| qwatch.agent.graph-investigator@1 | Sol medium | Persistent per conversation | Current graph question behavior. |
| qwatch.agent.context-compactor@1 | Sol medium | Ephemeral | Current durable conversation handoff. |
| qwatch.agent.dashboard-composer@1 | Sol medium | Persistent per dashboard conversation | Current constrained dashboard composition. |
| qwatch.agent.feedback-interpreter@1 | Sol medium | Persistent per feedback conversation | Current schema-bounded draft extraction. |
| qwatch.agent.capability-designer@1 | Sol high | Ephemeral | Define semantics, interfaces, datasets, and success conditions for new cells. |
| qwatch.agent.capability-builder@1 | Terra high | Ephemeral | Implement and package a well-specified capability. |
| qwatch.agent.replay-worker@1 | Luna low/medium | Ephemeral swarm | Process historical partitions and comparisons. |
| qwatch.agent.integration-reviewer@1 | Terra high | Ephemeral | Verify lineage, data correctness, integration, and deployment. |
| qwatch.agent.adversarial-reviewer@1 | Sol xhigh | Ephemeral fresh context | Attempt to falsify semantic and security conclusions. |
| qwatch.agent.world-architect@1 | Sol high/xhigh | Ephemeral | Compose broad successor Worlds or cognitive-router changes. |

The first seven profiles intentionally preserve current prompts and Sol-medium behavior. Later World revisions may route their successor versions to Terra or Luna after replay comparison.

## 16. Default compatibility World

The initial active World is conceptually:

~~~yaml
world: qwatch.world.legacy-compatible@1
parent: null
scope: installation

rootAgent:
  profile: qwatch.agent.root-investigator@1
  modelTier: sol
  reasoningEffort: medium

cognition:
  router: qwatch.cognition.bootstrap-router@1
  runtime: qwatch.runtime.codex-app-server@1

workflows:
  daoBaseline: qwatch.workflow.legacy-bootstrap@1

compatibility:
  http: qwatch.compat.current-http-api@1
  reactiveReads: qwatch.compat.current-convex-realtime@1
  tools: qwatch.compat.current-mcp-aliases@1
  manifest: qwatch.compat.manifest-1_3@1
  graph: qwatch.compat.graph-v1@1
  dashboard: qwatch.compat.dashboard-v1@1

deployments:
  ui: qwatch.ui.current-react-app@1
  repositoryRunner: qwatch.repository.runner-stack@1
  compatibilityProjection: qwatch.projection.legacy-convex@1

datasets:
  allBindings: compatibility-import-epoch-1
~~~

The real World lockfile lists every exact version and image digest from Section 13.

## 17. Existing signals represented in the new journal

The compatibility World recognizes these signal/command families:

| Signal or command | Workflow/effect |
| --- | --- |
| auth.login.requested | ChatGPT device-login capability |
| dao.create.requested | Create empty DAO workspace |
| github.organization.submitted | Discover sources, upsert DAO, queue baseline |
| dao.repositories.added | Update future evidence catalog only |
| dao.analysis.requested | Snapshot sources and start legacy bootstrap |
| evidence.repository.added | Create immutable successor run |
| investigation.reverify.requested | Create exact-evidence successor |
| run.retry.requested | Start a new attempt from valid checkpoints |
| run.cancel.requested | Propagate cancellation |
| graph.rebuild.requested | Start immutable graph/assembly derivation |
| conversation.message.received | Persist user message and run root chat turn |
| graph.question.received | Run graph investigator and persist evidence subgraph |
| dashboard.generate.requested | Compose, validate, hydrate, and persist dashboard |
| admin.feedback.received | Validate and append feedback; maybe propose learning |
| learning.reviewed | Activate or reject proposed DAO learning |
| admin.input.dismissed | Update input-request lifecycle |
| agent.run.completed | Wake waiting parent AgentRun |
| capability.deployment.changed | Refresh new-World tool/deployment readiness |

There is no token-transfer, delegation, Telegram, notification, or maintenance-cron signal subscription in this World.

## 18. Exact default workflows

### 18.1 GitHub organization onboarding

Input: a public GitHub organization URL.

Behavior:

1. Require the current ChatGPT-authenticated administrator.
2. Validate that the URL identifies an organization, not a repository.
3. Read at most ten 100-repository pages.
4. Exclude forks, archived, disabled, private, and empty repositories.
5. Infer the current repository roles and ranking.
6. Select at most 50 analysis repositories.
7. Create or update the DAO by normalized organization login.
8. Disable previously organization-discovered sources no longer in the selected set.
9. Upsert selected sources with their role and discovery provenance.
10. Snapshot all enabled sources into a new run revision.
11. Emit the queued event.
12. Start the legacy bootstrap workflow.
13. Return the current 202 response shape.

The source catalog is mutable for future runs. The run input snapshot is immutable.

### 18.2 Manual DAO and repository onboarding

An administrator MAY:

- Create an empty DAO.
- Add repositories without starting analysis.
- Analyze all currently enabled repositories.
- Analyze a selected subset.
- Use the legacy repository-first endpoint.

Adding a repository through an active investigation MUST create a successor run. Adding through general DAO source management MUST affect only future runs until analysis is requested.

### 18.3 Legacy baseline recipe

~~~mermaid
flowchart LR
    INTAKE["1. Intake"]
    GRAPH["2. Graph"]
    EXTRACT["3. Extraction"]
    RESOLVE["4. Resolution"]
    MATCH["5. Matching"]
    FACTS["6. Facts"]
    INTERPRET["7. Interpretation"]
    ASSEMBLE["8. Assembly"]

    INTAKE --> GRAPH --> EXTRACT --> RESOLVE --> MATCH --> FACTS --> INTERPRET --> ASSEMBLE
~~~

The workflow definition, not the generic Run Engine, owns this order.

#### Step 1: intake

Inputs:

- Run evidence-source snapshot.
- Repository URLs, roles, workspace keys, and any inherited commit pins.
- Current repository-runner version.
- Legacy structured-worker profile.

Behavior:

- Clone/fetch and resolve up to 50 repositories.
- Preserve the primary and secondary workspace layout.
- Enforce 500 MiB and 25,000-file limits per repository.
- Detect toolchains, compiler settings, networks, packages, configs, README, candidate address sources, and interesting files.
- Run current structured interpretation.
- Merge deterministic and interpreted chain IDs.
- Publish every full 40-character commit pin.

Output:

- repo-profile.json using repo-profile-v2.
- Source-pin events.
- Run chain IDs and warnings.

Failure:

- A fatal checkout/profile/agent error fails the step and run.

#### Step 2: graph

Inputs:

- Pinned repository set and repo-profile-v2.
- Repository compiler and fact capabilities.
- Graph schemas.

Behavior:

1. Compile the primary repository.
2. Extract repository facts.
3. Build deterministic protocol/repository/source/package/contract/function/role/inheritance/authorization/finding graph.
4. Publish the deterministic snapshot before semantic work.
5. Create content-addressed repository-revision jobs plus one integration job.
6. Process jobs with compatibility concurrency two.
7. Reuse exact-input cache outputs.
8. Convert individual semantic-job failure into an open uncertainty.
9. Merge and validate successful patches.
10. Publish an enriched snapshot.
11. If enriched publication fails, retain deterministic snapshot and finish with a warning.

Outputs:

- knowledge-graph-deterministic.json.
- jobs/inputHash.json for every attempted semantic job.
- knowledge-graph.json.
- Deterministic and optionally enriched snapshot dataset versions.

Promotion:

- Building and failed snapshots are never readable as published knowledge.
- Higher DAO run revision wins.
- Within one revision, enriched wins over deterministic.
- An older run cannot displace newer active knowledge.

#### Step 3: extraction

Inputs:

- Pinned source tree.
- Deterministic address extraction.
- Current structured-worker profile.

Behavior:

- Extract deterministic JSON and text address claims.
- Ask the model for fuzzy claims, repository kind, and proposed route.
- Accept only exact supplied source paths, valid addresses, valid chain shape, confidence in range, and nonempty basis.
- Deduplicate by chain-or-unknown plus lowercased address, retaining highest confidence.
- Apply the deterministic route gate.

Route rules:

- Zero candidates force resolution, matching, facts, and interpretation to skip.
- Any candidate forces resolution, matching, and facts to run.
- Interpretation may remain skipped.
- Graph and assembly always run.

If a required chain lacks a provider and discovery is enabled:

- Start the RPC-discovery agent.
- Prefer official documentation.
- Try at most three public candidates per chain.
- Stop after one validates.
- Convert discovery failure into a warning.

Output:

- address-candidates.json using address-candidates-v1.
- Validated execution plan.

#### Step 4: resolution

Inputs:

- address-candidates-v1.
- Validated execution route.
- Current DAO-scoped provider set.

If skipped, publish an empty onchain-resolution-v1 object with reason.

Otherwise:

- Snapshot chain ID, block number, block hash, and sanitized provider provenance.
- Resolve candidates with compatibility concurrency 12.
- Read runtime code and EIP-1967 implementation, admin, and beacon slots at the pinned block.
- Resolve beacon implementation.
- Preserve statuses chain_unknown, rpc_unconfigured, rpc_error, no_code, and resolved.
- Detect likely governor/timelock relationships.
- Replay CallScheduled in 100,000-block chunks, capped at 25,000 logs.
- Resolve newly discovered timelock targets.
- Treat missing provider and individual RPC failures as partial warnings.

Output:

- onchain-resolution.json using onchain-resolution-v1.
- Observed block bindings.

#### Step 5: matching

Inputs:

- onchain-resolution-v1.
- Execution plan.
- Repository profile and compiler capability.

If skipped or no code-bearing contracts exist, emit bytecode-only/no-source records and reason.

Otherwise:

- Compile the primary contract repository.
- Compare runtime bytecode while masking immutable and library regions.
- Distinguish full match, metadata-stripped partial match, mismatch, and no source.
- Fall back to Sourcify metadata and selector extraction.
- Try at most three deployment-derived compiler variants.
- Preserve explorer verification and local reproducible compile as separate evidence rungs.

Output:

- bytecode-matches.json using bytecode-matches-v1.
- Registered compiled-artifact objects.

Compatibility concurrency for contract matching is six.

#### Step 6: facts

Inputs:

- bytecode-matches-v1.
- onchain-resolution-v1.
- Matched repository artifacts.

If skipped, publish the current empty dao-facts-v1 shape and reason.

Otherwise:

- Extract ABI functions, selectors, storage layouts, source roles, inheritance, gating, semantic excerpts, and Slither findings.
- Add bytecode-only functions.
- Read owner at the observed block.
- Replay role grant/revoke events from deployment.
- Classify holders as EOA or contract.
- Add proxy-delegation and timelock-target call edges.

Output:

- fact-tables.json using dao-facts-v1.

#### Step 7: interpretation

Inputs:

- Bounded deterministic fact tables and semantic evidence.
- Current structured-worker profile.

If skipped, publish current empty annotation shape and reason.

Otherwise, the model may annotate only supplied IDs. The validator MUST:

- Reject invented contract, function, or role IDs.
- Require confidence in range zero through one.
- Require a nonempty evidence basis.
- Validate monitoring-recommendation fact references.

Output:

- annotations.json with contract criticality, function blast radius, role descriptions, governance summary, recommendations, and warnings.

#### Step 8: assembly

Inputs:

- Every phase output.
- Previous compatible DAO manifest.
- Active graph snapshot.

Behavior:

- Join facts and accepted annotations.
- Compute privileged functions, timelocks, reachable targets, and externally held/orphaned powers.
- Compute completed/skipped phase lists.
- Derive current monitoring plan.
- Validate referential integrity and confidence/basis pairs.
- Compute current material diff.
- Render the current Markdown report.
- Register all three assembly artifacts.
- Publish manifest 1.3.0 atomically.
- Promote only if this revision is not older than the currently active manifest revision.
- Complete the run at progress 100.

Outputs:

- manifest.json.
- manifest-diff.json.
- report.md.
- Persisted manifest/report record.
- Final ordered success event.

### 18.4 Retry and interruption

Native retry semantics:

1. A run definition and its original step outputs never mutate.
2. Retry creates a new RunAttempt linked to the same WorkflowRun.
3. A completed or skipped step whose output objects validate is reused.
4. A missing or corrupt checkpoint is rebuilt and recorded as a new StepRun.
5. The compatibility projection shows the same run returning to queued/running.
6. A failed main step fails the attempt and projects the current run as failed.
7. There is no silent infinite retry.

The compatibility World initially preserves manual retry for main phases. Graph write-rate retries and RPC retries retain their current policies.

Legacy scheduler values retained by the compatibility recipe are:

- Default four concurrent runs, configurable from one through eight.
- 60-second run leases.
- Heartbeat every 20 seconds.
- Current two-second queue responsiveness as an observable upper-bound target, even if the native scheduler is event-driven.
- Graph semantic-job concurrency two.
- Resolution concurrency twelve.
- Matching concurrency six.

Graph snapshot compatibility publication retains:

- Node batches of 40.
- Edge batches of 50.
- Uncertainty batches of 25.
- Approximate mutation payload ceiling of 180 KiB, or 100 KiB for uncertainty batches.
- 100 ms write pacing.
- Up to five write-rate retries using exponential 250 ms base backoff.

Worker recovery MUST:

- Prioritize stale/interrupted work before new queued work.
- Fence a worker immediately after lease loss.
- Propagate cancellation to active AgentRuns and Fabric processes.
- Never allow a late fenced worker to publish a current binding.

### 18.5 Exact-evidence re-verification

Re-verification creates a successor run with:

- Same repository evidence-source set.
- Same commit pins.
- Parent/revision lineage.
- Reused intake and extraction output objects.
- New graph, resolution, matching, facts, interpretation, and assembly work.

Because graph precedes extraction in the recipe, the reused extraction checkpoint already exists when iteration reaches that step. Graph still runs immediately after reused intake.

### 18.6 Graph rebuild

The current endpoint remains, but native behavior is:

1. Create a GraphBuild derivation linked to the selected run.
2. Reuse the selected run's pinned source and relevant upstream objects.
3. Create new graph jobs and snapshot dataset epochs.
4. Create a new assembly/manifest version referencing the selected graph.
5. Atomically project it as the selected run's current graph/manifest.
6. Retain every prior snapshot, manifest, artifact, and hash.

### 18.7 Chat

For each user message:

1. Resolve selected scope:
   - Explicit run when the operation supports it.
   - Otherwise the DAO's active graph snapshot run.
   - Otherwise the DAO's latest run.
2. Create or validate conversation scope.
3. Compact before the turn if the configured successful-turn limit is reached.
4. Detect and stage contextual RPC endpoints.
5. Persist the redacted user message before invoking Codex.
6. Return the NDJSON accepted record.
7. Run the root AgentRun with current orientation and durable continuity.
8. Stream sanitized bounded activity.
9. On success, persist assistant message, thread pointer, title, and turn count.
10. Return complete.
11. On failure, retain the user message and return a generic error.

Missing/exhausted persisted threads receive exactly one fresh-thread recovery attempt.

Compatibility conversation/runtime bounds are:

- User message: 8,000 characters.
- Compaction threshold: eight successful turns by default.
- Stored summary: 12,000 characters.
- Continuity summary: 8,000 characters.
- Recent continuity messages: approximately 20,000 characters total.
- One recent message in continuity: 4,000 characters.
- Codex turn timeout: 30 minutes.
- MCP capability timeout: 30 minutes.
- RPC-provider tool watchdog: 75 seconds.

### 18.8 Graph question

1. Resolve a current or historical published graph.
2. Start or resume a graph-scoped conversation.
3. Require the graph investigator to call qwatch.graph.query.
4. Require exact node and edge keys.
5. Filter returned keys against the immutable snapshot.
6. Persist question and answer pinned to that snapshot.
7. Return readable Markdown and the smallest supporting subgraph.

### 18.9 Dashboard generation

1. Require a completed manifest.
2. Resolve a conversation pinned to exactly that run.
3. Build deterministic dashboard evidence and dataset target IDs.
4. Include approved active DAO learnings only as context.
5. Ask the constrained dashboard composer for qwatch-dashboard-v1.
6. Validate catalog versions, components, datasets, targets, interactions, layouts, and input requests.
7. Add the admin-input block when valid requests exist and capacity allows.
8. Append a new dashboard version.
9. Preserve prior generated dashboards.
10. Hydrate evidence rows on read from immutable manifest plus current feedback/input/learning state.

### 18.10 Feedback and learning

1. Select a catalog feedback capability and exact target.
2. Optionally use the feedback interpreter to prefill allowed fields.
3. Validate again server-side.
4. Append an admin feedback event.
5. If it answers an input request, mark the request answered.
6. Immediately update derived attention state.
7. If eligible, append a pending learning proposal.
8. Activate durable DAO learning only after approve.
9. Preserve rejected and superseded proposals.
10. Never rewrite chain/repository observations with administrator feedback.

Feedback-to-learning mapping remains:

| Feedback capability | Learning proposal |
| --- | --- |
| attention.acknowledge@1 | none |
| attention.mark_expected@1 | dao_memory |
| attention.change_priority@1 | priority_policy |
| attention.resolve@1 | playbook |
| entity.identify_wallet@1 | identity_mapping |
| change.classify@1 | dao_memory |
| dashboard.block_preference@1 | dashboard_preference |

## 19. Data ownership and target mapping

### 19.1 Core-owned records

The Core Plane owns:

- Objects and object locations.
- Events.
- World Revisions and active pointers.
- Capability/workflow/agent-profile/schema versions.
- WorkflowRun, StepRun, CapabilityRun, ToolRun, and AgentRun lineage.
- Dataset identities and epochs.
- Image/build/deployment manifests.
- Resource metadata and protected secrets.
- Protected snapshots and backup indexes.

### 19.2 Capability-owned data

DAO, graph, dashboard, conversation, and future monitoring data are capability datasets. They can use agent-created physical stores, but their logical versions and lineage are registered in Core.

### 19.3 Current Convex table mapping

| Current logical table | Native target |
| --- | --- |
| daos | dataset dao.workspaces/v1 plus active World/graph/manifest projection pointers |
| evidenceSources | dataset dao.evidenceSources/v1 |
| daoRuns | WorkflowRun compatibility projection plus dao.analysisRuns/v1 |
| runEvidenceSources | immutable Run input bindings and dao.runEvidenceSources/v1 |
| runPhases | StepRun compatibility projection |
| runEvents | Event journal compatibility projection |
| artifacts | ObjectVersion plus run artifact bindings |
| manifests | dataset dao.manifests/1.3 and report objects |
| graphSnapshots | dataset graph.snapshots/v1 |
| graphNodes | dataset graph.nodes/v1 |
| graphEdges | dataset graph.edges/v1 |
| graphUncertainties | dataset graph.uncertainties/v1 |
| graphJobs | StepRun/AgentRun plus graph.enrichmentJobs/v1 projection |
| dashboards | dataset dashboard.specifications/v1 |
| adminInputRequests | dataset admin.inputRequests/v1 |
| adminFeedbackEvents | append-only dataset admin.feedback/v1 |
| learningProposals | dataset dao.learningProposals/v1 |
| daoLearnings | dataset dao.activeLearnings/v1 |
| conversations | dataset conversation.registry/v1 plus logical AgentRun references |
| rpcProviders | Resource Broker provider records plus sanitized projection |
| rpcSecretStaging | expiring Resource Broker secret handoff objects |
| messages | append-only dataset conversation.messages/v1 |

Every imported Convex record receives:

~~~text
legacyRef
  system: convex
  table
  legacyId
  legacyCreationTime
  nativeObjectOrRecordId
  importBatchId
~~~

Legacy IDs remain stable in compatibility responses.

### 19.4 Ordering compatibility

Migration MUST preserve:

- Run event sequence.
- Convex creation time for tables without explicit createdAt.
- Newest 100 messages in chronological order for a selected conversation.
- Existing DAO aggregate message ordering behavior.
- Newest 50 conversations.
- Revision-descending DAO run lists.
- URL-sorted source lists.
- Current graph seed/neighbor limits and truncation flags.
- Latest-created dashboard selection for a run.

### 19.5 Hash compatibility

The importer stores separately:

- Recorded legacy content hash.
- Actual imported blob byte hash.
- Legacy semantic manifest hash.
- Native canonical semantic hash, if generated.

It MUST NOT assume these hashes are interchangeable.

If a current fixed path's bytes do not match the registered legacy hash, the importer:

1. Imports the actual bytes as an unverified legacy object.
2. Retains the expected legacy hash.
3. Emits migration.artifact.hash_mismatch.
4. Does not fabricate a verified association.

## 20. API and reactive-read compatibility

The current React client directly uses these reactive read contracts:

- daoRuns.listDaos
- daoRuns.getDao
- daoRuns.get
- conversations.list
- messages.list
- knowledgeGraph.getSummaryForDao
- knowledgeGraph.exploreDao
- knowledgeGraph.listJobs
- dashboards.getForRun

The compatibility projection MUST preserve their shapes and push/reactive behavior. Polling-only replacement is not parity.

Required read shapes:

| Read contract | Required result |
| --- | --- |
| daoRuns.listDaos | DAO plus enabled sourceCount, latestRun, and activeGraphSnapshot |
| daoRuns.getDao | dao, URL-sorted sources, revision-descending runs, activeGraphSnapshot |
| daoRuns.get | run, DAO, ordered phases/events, artifacts, manifest, sources, including synthesized legacy primary source |
| conversations.list | Newest 50 conversations in current scope |
| messages.list | Current conversation/DAO/run scope and ordering semantics |
| knowledgeGraph.getSummaryForDao | Snapshot, kind/relation counts, open uncertainties, and high-confidence agent concepts |
| knowledgeGraph.exploreDao | Bounded nodes/edges, related uncertainty, totals, and truncation |
| knowledgeGraph.listJobs | Creation-ordered graph enrichment jobs |
| dashboards.getForRun | Latest dashboard, hydrated blocks, feedback, open requests, proposals, active learnings, and observed blocks |

The HTTP gateway MUST preserve:

### Authentication

- GET /health
- GET /auth/status
- POST /auth/start
- POST /auth/logout

### Conversations

- POST /conversations
- POST /chat

### DAO and run control

- POST /daos/from-github-organization
- POST /daos
- POST /daos/{daoId}/repositories
- POST /daos/{daoId}/runs
- POST /daos/{daoId}/analyze
- POST /bootstrap/runs
- POST /bootstrap/runs/{runId}/retry
- POST /bootstrap/runs/{runId}/repositories
- POST /bootstrap/runs/{runId}/reverify
- POST /bootstrap/runs/{runId}/cancel
- POST /bootstrap/runs/{runId}/graph/rebuild

### Graph

- POST /graph/ask

### Dashboard and learning

- GET /dashboards/catalog
- POST /dashboards/generate
- POST /feedback/interpret
- POST /feedback
- POST /learning-proposals/{id}/review
- POST /admin-input-requests/{id}/dismiss

### Internal compatibility

- POST /internal/agent/tasks

The old routes are adapters into native commands and capabilities. New native APIs MAY coexist, but the current client does not depend on them for parity.

## 21. Intentional internal corrections

The new system corrects these current implementation accidents:

| Current behavior | Native correction | Compatibility treatment |
| --- | --- | --- |
| Fixed artifact paths can be overwritten | Immutable ObjectVersions and logical bindings | Current paths resolve to selected/latest object |
| runPhases.inputHash contains output hash | Record true inputHash and output hashes separately | Preserve old field value for imported/projected legacy rows |
| Manifest semantic hash differs from file hash | Store both explicitly | Return current recorded contentHash where expected |
| Report/diff lack artifact rows | Register every output object | Existing download names unchanged |
| Runner outputs live outside main artifact registry | One object namespace | Legacy paths remain resolvable |
| Graph rebuild deletes manifest and rewrites paths | New graph/manifest epoch | Endpoint projects newest epoch as current |
| Late old run can update latestManifestId | Monotonic revision promotion | Correct documented latest behavior |
| Skipped phase can rerun after crash | Skipped is a terminal StepRun | Legacy status remains skipped |
| Cancellation does not interrupt active work | Propagated cancellation and lease fencing | Current endpoint response unchanged |
| Queue can starve stale recovery | Stale recovery priority | No API change |
| Heartbeat loss can be ignored | Immediate publication fencing | No API change |
| Tool catalog cached for process lifetime | World-pinned dynamic catalog | Existing threads remain pinned; new World threads see new tools |
| Model and effort are unspecified | Explicit resolved model/effort per AgentRun | Root and legacy semantic workers initially Sol medium |
| clearAll can delete every table | Operator-only development utility outside agent catalog | Never exposed to Sol or public API |

## 22. Exact transformation process

Each stage produces a new immutable deployment/World revision. No stage combines a data migration, runtime rewrite, and UI rewrite in one cutover.

### Stage 0: freeze and prove the current baseline

Changes:

1. Assign the current repository commit the identity qwatch.world.source-baseline@1.
2. Resolve and record actual image digests for every current latest/stable image.
3. Store the fully resolved Compose configuration.
4. Store the current Convex schema and function bundle.
5. Store dashboard/catalog.json.
6. Store the current 14 capability definitions and three internal aliases.
7. Store every hardcoded agent instruction/profile.
8. Store the eight-phase recipe.
9. Select golden records covering completed, partial, failed, cancelled, successor, reverify, multi-repository, graph, dashboard, feedback, and conversation behavior.
10. Snapshot every named volume.
11. Perform a restore drill before changing production state.

Add missing baseline coverage for:

- Repo-runner HTTP contracts.
- Compose boot and readiness.
- Worker restart after each phase.
- Logical Convex export/import.
- Volume hash inventory.

Exit gate:

- Existing agent-api tests pass.
- Existing dao-orchestrator tests pass.
- Root typecheck/build passes.
- Compose validation passes.
- Golden export and restore report are stored as immutable migration artifacts.

Rollback: restore the unchanged current Compose stack and volume snapshot.

### Stage 1: introduce World identity without changing execution

Changes:

1. Start Core Postgres, journal, object catalog, World Catalog, and projection service beside the existing stack.
2. Register the entire current Compose application as qwatch.world.legacy-wrapped@1.
3. Register each current service as a coarse initial Capability Cell.
4. Add worldRevisionId to all newly mirrored run, tool, agent, and deployment records.
5. Put the World Router in front of the existing Agent API while forwarding all behavior unchanged.
6. Mirror current state transitions into generic Core events.
7. Do not give Sol Fabric Docker access yet.

Traffic:

- Existing Agent API and Convex remain canonical writers.
- Core is an observed mirror.
- React remains unchanged.

Exit gate:

- Every new legacy run, message, dashboard, graph publication, and feedback event has a correlated Core event and World ID.
- Compatibility responses are byte/shape equivalent.

Rollback: route directly to the existing Agent API and stop mirror consumers.

### Stage 2: export current data and establish immutable object truth

Logical Convex export:

1. Pause writes at a short declared export watermark or use a consistent logical export.
2. Export all 22 tables with every optional field, identifier, and creation time.
3. Record table counts and cross-reference counts.
4. Import in dependency order:

~~~text
DAO rows without mutable pointers
evidence sources
runs in parent order
run sources, phases, events, artifacts, manifests
graph snapshots in parent order
graph nodes, edges, uncertainties, jobs
conversations
dashboards
admin input requests
feedback
learning proposals
DAO learnings
RPC providers and staging metadata
messages
repair DAO and answered-request pointers
~~~

Filesystem import:

1. Enumerate analysis-data.
2. Copy every file into content-addressed Core storage.
3. Verify registered sizes and hashes.
4. Preserve graph-job cache keys and payloads.
5. Enumerate repo-work repositories, generated outputs, and compile caches.
6. Import registered runner artifacts.
7. Record repository commit/workspace inventory for rebuildable data.
8. Snapshot codex-home separately; do not expose it to Fabric.

Secret migration:

- Active RPC endpoints become Resource Broker secret objects.
- Public projections retain provider ID, fingerprint, sanitized host, chain, scope, provenance, and health.
- Expired staging records are audit metadata only and cannot become reusable secret handles.

Traffic:

- Legacy remains canonical writer.
- New object reads shadow legacy fixed-path reads.

Exit gate:

- Every registered artifact either verifies or has an explicit mismatch event.
- Every logical record has a legacyRef.
- Referential integrity and table counts match.
- A restore from Core objects plus logical export succeeds.

Rollback: continue reading legacy Convex and volumes; imported objects remain harmless immutable copies.

### Stage 3: dual publication and compatibility projections

For every current mutation:

1. Execute the legacy mutation.
2. Append the corresponding Core event with the same correlation ID.
3. Publish any new immutable object.
4. Update native datasets.
5. Update the compatibility projection.
6. Compare legacy and projected results.

Continuous comparators cover:

- DAO list/details.
- Run/phase/event/artifact state.
- Manifest JSON/report bytes.
- Active graph selection.
- Graph explorer node/edge keys.
- Message scope and ordering.
- Dashboard selection and hydration.
- Feedback-derived attention.
- Pending and approved learning.
- Sanitized provider descriptions.

Exit gate:

- No unexplained comparator difference for golden fixtures or a live observation window.
- Projection rebuild from the journal produces the same result.

Rollback: keep legacy reads/writes authoritative and discard/rebuild projections.

### Stage 4: replace the Codex wrapper with Agent Broker

Changes:

1. Move App Server ownership from agent-api/src/codex-app-server.mjs into kernel.agent-broker@1.
2. Discover model inventory and supported efforts at startup.
3. Materialize the default agent profiles from Section 15.
4. Start the logical root explicitly as Sol medium.
5. Represent current pipeline tasks, graph questions, dashboard composition, feedback interpretation, and compaction as AgentRuns.
6. Persist thread/turn/model/effort/profile/World/input/output/tool lineage.
7. Preserve the current prompts verbatim in version 1 profiles.
8. Preserve current read-only Core access and web-search behavior.
9. Add subagent spawn/message/steer/await/interrupt primitives.
10. Preserve one-shot persisted-thread recovery and current compaction bounds.

Traffic:

- Existing HTTP handlers call Agent Broker adapters.
- Output parsers and validators remain unchanged.

Exit gate:

- All current agent behaviors pass through AgentRun.
- Current output schemas and progress filtering pass existing tests.
- Root is recorded as Sol medium.
- A test root can spawn one Luna, Terra, and Sol child with explicit effort.
- App Server restart reconstructs waiting tasks from durable envelopes.

Rollback: rebind agent runtime to qwatch.compat.legacy-codex-wrapper@1.

### Stage 5: replace the static MCP dispatcher with World Tool Gateway

Changes:

1. Import current capability definitions as immutable schemas.
2. Map all 14 names according to Section 14.
3. Replace process-lifetime catalog caching.
4. Resolve tools from the AgentRun's pinned World.
5. Journal requested/completed/failed ToolRuns.
6. Scope call credentials to World, AgentRun, capability, operation, and resources.
7. Retain the old switch behind qwatch.compat.legacy-capability-adapter@1.
8. Publish catalog-change events for newly created threads.

Exit gate:

- Existing MCP protocol tests pass.
- Existing threads keep their pinned catalog.
- A child AgentRun in a run-local successor World sees an added capability without restarting the Agent Broker.
- Tool results include immutable capability version and native lineage while compatibility aliases retain current shape.

Rollback: bind all aliases back to the legacy adapter.

### Stage 6: provision the separate rootless Fabric Plane

One-time VPS provisioning:

1. Create qwatch-core and qwatch-fabric unprivileged users.
2. Allocate distinct subordinate UID/GID ranges.
3. Install/start distinct rootless Docker daemons and data roots.
4. Ensure qwatch-fabric is not in the host docker group.
5. Ensure no agent-controlled container sees /var/run/docker.sock.
6. Put Fabric in a host resource slice with a Core CPU/memory/disk reserve.
7. Configure host firewall so Fabric-published ports are not directly public.
8. Start Fabric Gateway and protected registry interfaces.
9. Configure protected snapshots of registered Fabric durable volumes.

First Fabric workloads:

- Agent workbench.
- Rootless build driver.
- Existing repo-runner image.
- Docker event recorder.

Exit gate:

- Sol can build and run arbitrary userspace images and Compose projects in Fabric.
- Complete deletion of Fabric containers/images/volumes cannot delete Core journal, objects, registry records, Codex credentials, or backups.
- Fabric reconstruction from declared World plus snapshots succeeds.
- Repo-runner parity and isolation tests pass.

Rollback: keep current repo-runner and disable Fabric bindings. Core state is unchanged.

### Stage 7: extract repository and evidence capabilities

Move first:

1. checkout-and-pin
2. workspace-layout
3. profile
4. deployment-extract
5. search
6. read
7. compile
8. fact-extract
9. Slither

Method:

- Initially package the existing repo-runner code unchanged as one Fabric stack.
- Register each route as a separate versioned interface.
- Split containers only when independent evolution requires it.
- Move runner artifacts into the Core object namespace at publication time.
- Keep workspaces and caches in Fabric.
- Preserve current public-GitHub, path, size, file, process, and output bounds in compatibility versions.

Exit gate:

- Current repository tests and new runner contract tests pass.
- Same fixture produces same commit pins, profile schema, candidates, compile artifacts, facts, and search/read results.
- No Core or RPC credential appears in the runner environment.

Rollback: rebind repository interfaces to the original repo-runner adapter.

### Stage 8: convert the fixed orchestrator into generic workflow execution

Changes:

1. Encode the eight-phase list as qwatch.workflow.legacy-bootstrap@1.
2. Encode each phase as a composition capability from Section 13.8.
3. Replace daoRuns/runPhases leasing as execution authority with WorkflowRun/StepRun.
4. Keep daoRuns/runPhases as live compatibility projections.
5. Fence publication on lease loss.
6. Propagate cancellation.
7. Make completed and skipped terminal checkpoints.
8. Represent reverify as successor WorkflowRun.
9. Represent graph rebuild as derivation.
10. Register every artifact.

Traffic:

- Run creation writes native command/event first.
- Projection makes it immediately visible to the unchanged UI.
- Generic scheduler executes the exact legacy workflow.

Exit gate:

- Restart at every step boundary resumes correctly.
- Missing checkpoint rebuild is recorded.
- No duplicate current publication occurs.
- Current run progress/status/events are projection-compatible.
- Exact phase order and skip gates pass.

Rollback: route new run creation to the legacy orchestrator; native shadow records remain.

### Stage 9: extract chain, graph, manifest, and dashboard families

Cut over one binding family at a time:

1. RPC registry and read-only calls.
2. Chain snapshot and runtime/proxy resolution.
3. Timelock crawl and permission replay.
4. Bytecode match and Sourcify.
5. Fact composition and semantic annotation.
6. Deterministic graph.
7. Graph job planner/enrichment/cache/merge.
8. Graph publication/query/explorer.
9. Manifest/diff/report/monitoring plan.
10. Dashboard composition/validation/hydration.
11. Feedback/input/learning.
12. Conversations/messages/resources.

Every family switch:

- Creates a new World revision.
- Runs shadow comparison.
- Changes one logical binding.
- Has a pointer rollback.

Exit gate:

- All behavior scenarios in Section 25 pass through native capabilities.
- Compatibility projections are rebuildable from Core history.

### Stage 10: unchanged React cutover

Changes:

1. Keep qwatch.ui.current-react-app@1 unchanged.
2. Serve existing HTTP paths through World Router.
3. Serve current Convex-shaped reactive reads from qwatch.compat.current-convex-realtime@1.
4. Verify optimistic chat and live run/graph/dashboard updates.
5. Do not redesign the UI during this stage.

Exit gate:

- Existing frontend build passes.
- All current user journeys work without UI source changes.
- Reactive behavior is no worse than current behavior.

Rollback: point Vite/proxy and Convex client back to legacy services.

### Stage 11: shadow replay and atomic activation

For every representative fixture:

1. Run the original wrapped World.
2. Run qwatch.world.legacy-compatible@1 in shadow.
3. Compare deterministic outputs exactly.
4. Compare model outputs structurally and by evidence validity.
5. Exercise failure, cancellation, restart, and recovery.
6. Produce a signed/immutable conformance report.

Activation:

1. Stage a complete candidate Compose project.
2. Backfill compatibility projections to activation event sequence E.
3. Verify readiness.
4. Append world.revision.activated with E.
5. Atomically switch World Router and event-delivery pointer.
6. Keep existing runs pinned to the World they started under.
7. Drain old services without deleting data.

Rollback:

- Switch active pointers to the previous World.
- Catch it up from event sequence E if needed.
- Do not reverse migrations or delete candidate data.

### Stage 12: seal, do not erase, the old runtime

After a declared observation window:

- Stop new legacy Convex writes.
- Keep its databases and volumes read-only for recovery.
- Stop the monolithic dao-orchestrator.
- Remove direct runner-token possession from application handlers.
- Remove process-lifetime MCP catalog caching.
- Remove fixed phase unions from generic runtime storage.
- Move development-only dashboards/watchers/literal secrets/bind mounts out of production Compose.
- Retain the old images, prompts, schemas, data exports, and qwatch.world.legacy-wrapped@1 indefinitely.

The legacy World remains runnable as an immutable compatibility reference.

## 23. Current source-to-target map

| Current source area | First transformation | Final target |
| --- | --- | --- |
| compose.yaml | Register whole stack as wrapped World | Core Compose plus dynamic Fabric World projects |
| dao-orchestrator/src/lib.mjs phase list | Import unchanged recipe | qwatch.workflow.legacy-bootstrap@1 |
| dao-orchestrator/src/server.mjs scheduler | Mirror runs/events | Generic Run Engine and scheduler |
| dao-orchestrator/src/capabilities.mjs definitions | Import aliases/schemas | World Tool Gateway bindings |
| dao-orchestrator/src/capabilities.mjs static switch | Legacy adapter | Individual Capability Cells |
| dao-orchestrator/src/phases.mjs | Wrap each phase | Phase composition cells |
| dao-orchestrator/src/knowledge-graph.mjs | Wrap algorithms unchanged | Graph Capability Cells |
| dao-orchestrator/src/rpc-providers.mjs | Wrap registry unchanged | Resource Broker plus RPC cells |
| dao-orchestrator/src/governance-proposals.mjs | Wrap unchanged | Tally proposal capability |
| repo-runner/src/server.mjs | First Fabric workload | Versioned repository capability stack |
| agent-api/src/codex-app-server.mjs | Preserve prompts/adapters | Agent Broker and Agent Profiles |
| agent-api/src/dao-tools-mcp.mjs | Preserve protocol | World Tool Gateway |
| agent-api/src/server.mjs | Compatibility API | World Router plus command/capability adapters |
| agent-api conversation/RPC/dashboard modules | Version unchanged first | Corresponding Capability Cells |
| convex/schema.ts and functions | Compatibility source/projection | Native datasets plus realtime compatibility |
| dashboard/catalog.json | Publish immutable catalog version | qwatch.dashboard.catalog@1 |
| src React application | Keep unchanged | qwatch.ui.current-react-app@1 |

## 24. World and capability activation rules

### 24.1 Staging

A candidate World is ready to stage only when:

- Every capability manifest validates.
- Every image is addressable by digest.
- Required resources resolve.
- Required dataset versions exist or have build plans.
- Tool schemas compile without alias collision.
- Deployment health definitions exist.
- Parent and input lineage is complete.

### 24.2 Activation

Activation:

1. Starts candidate deployments separately.
2. Builds/backfills candidate datasets.
3. Reaches declared source watermark.
4. Records readiness.
5. Appends one activation event.
6. Atomically changes logical bindings.

Only one activation lease exists per scope at a time. Sol may hold or delegate it.

### 24.3 Existing runs

Existing WorkflowRuns and AgentRuns remain pinned to their starting World.

They may:

- Continue unchanged.
- Fork a child in a successor run-local World.
- Rebase at a declared checkpoint.

They never silently inherit a changed tool, schema, model, dataset, or service.

### 24.4 Rollback

Rollback changes the active pointer. Old images and dataset epochs remain addressable. No destructive down-migration runs.

## 25. Conformance and acceptance

### 25.1 Existing test suite

The current agent-api and dao-orchestrator tests become the first Legacy World contract suite. They are retained, not rewritten to bless new behavior.

The baseline audit found:

- 32 agent-api tests passing.
- 34 dao-orchestrator tests passing.
- Root TypeScript typecheck passing.
- Docker Compose configuration validation passing.

### 25.2 Required black-box scenarios

The new World MUST pass:

1. Empty installation and ChatGPT device login.
2. Empty manually created DAO.
3. GitHub organization onboarding with identical fixture filtering/ranking and 50-source cap.
4. Legacy repository-first DAO.
5. Multi-repository run with every commit pinned and repository-qualified provenance.
6. Source-only library with no address claims: deployment phases skipped, graph/manifest/report still produced.
7. Deployment repository with proxy, matching, roles, manifest, diff, and monitoring outputs.
8. Missing RPC: completed partial baseline with warnings.
9. RPC chain mismatch and non-read-only call rejection.
10. Private RPC pasted into chat never appearing in durable message, progress, result, or log.
11. Public RPC discovery bounded to official provenance and candidate count.
12. Tally proposal calls independently checked against on-chain evidence.
13. Worker death after every phase boundary.
14. Missing/corrupt checkpoint rebuild.
15. Graph semantic-job failure becoming an uncertainty while deterministic graph remains queryable.
16. Late older graph/manifest unable to displace newer revision.
17. Exact reverify successor reusing intake/extraction.
18. Repository addition creating successor without changing parent.
19. Cancellation during Codex, compile, RPC, and graph work.
20. Persisted-thread context exhaustion with exactly one recovery.
21. Conversation compaction at configured limit.
22. User message retained when Codex response fails.
23. Historical graph selection and exact-key graph question.
24. Dashboard generation/regeneration with catalog validation.
25. All seven feedback capability types.
26. Input request answer, dismissal, and expiry.
27. Learning proposal approve/reject and active-learning behavior.
28. Manifest 1.3.0 and existing report/diff downloads.
29. Existing UI reactive updates.
30. Total Fabric loss followed by reconstruction.
31. Core restore with Fabric unavailable.
32. Run-local capability creation and immediate child-Agent use.

### 25.3 Deterministic comparison

Compare exactly where inputs are pinned:

- Repository URLs, roles, workspace keys, and commits.
- Deterministic profile fields.
- Address candidates and source paths.
- Execution-plan gate decisions.
- RPC block/hash provenance under the same mock.
- Proxy resolution.
- Bytecode match classification.
- Fact IDs and deterministic graph keys.
- Manifest schema and referential integrity.
- Diff kinds.
- Monitoring watch topics/selectors.
- Dashboard validator acceptance/rejection.
- Feedback-to-learning mapping.

### 25.4 Model-output comparison

Model output is not expected to be byte-identical. It must satisfy:

- Same output schema.
- All referenced IDs exist.
- All evidence references resolve.
- Confidence and basis constraints hold.
- Mandatory deterministic gates are unchanged.
- No unsupported observed fact is introduced.
- Uncertainty is preserved rather than silently guessed.

For a strict regression lane, use the legacy Sol-medium profile and frozen prompts.

### 25.5 Data migration acceptance

- All 22 table counts reconciled.
- Every reference resolves or is reported as a pre-existing orphan.
- Creation-time ordering preserved.
- All current IDs resolve through legacyRef.
- Every registered artifact verifies or has an explicit mismatch event.
- Every active graph/manifest/dashboard pointer resolves.
- Active RPC resources either migrate safely or are marked unavailable without exposing the endpoint.
- Restore drill passes.

### 25.6 Runtime acceptance

- Core remains ready while Fabric is rebuilding.
- Model-dependent tasks wait during logout rather than corrupting/failing unrelated work.
- Scheduler gives stale work recovery priority.
- Lease loss prevents publication.
- Cancellation reaches child agents and containers.
- A World activation is atomic.
- A rollback needs only pointer changes and event catch-up.
- Sol can create an arbitrary userspace Docker stack without obtaining host/Core root.

## 26. Completion definition

The current system is considered reproduced only when:

1. qwatch.world.legacy-compatible@1 contains every required cell in Section 13.
2. The current React application operates unchanged against compatibility interfaces.
3. Every current user journey passes.
4. Every current record and artifact remains readable by its legacy ID/path contract.
5. Native journal/object/World/run/agent/deployment lineage exists for new work.
6. The root is explicitly Sol medium and can create heterogeneous subagents.
7. Sol has full control of the separate rootless Fabric Docker universe.
8. Sol can create a new capability, database/schema epoch, image, and run-local World and use it from a child AgentRun without restarting Core.
9. The previous World can be restored after total Fabric destruction.
10. The original wrapped World remains retained as immutable history.

Only after this completion definition is met should Qwatch add transfer/delegation ingestion and other new default security capabilities.

## 27. Recommended first post-parity capability family

After parity, the first new default family should be token transfer, delegation, and voting-power ingestion because it exercises all new primitives:

- Signal ingestion.
- Live plus historical data.
- Dynamic watch scopes.
- Chain-finality/reorg observations.
- Protocol-specific capability creation.
- New database epochs.
- Parallel replay agents.
- Case-local World activation.
- Long-running container services.

It is intentionally not part of the parity cutover. Adding it earlier would make it difficult to distinguish architectural migration failures from new monitoring behavior.

## 28. Repository evidence for this specification

Primary current contracts:

- compose.yaml
- README.md
- convex/schema.ts
- convex/daoRuns.ts
- convex/knowledgeGraph.ts
- convex/conversations.ts
- convex/messages.ts
- convex/dashboards.ts
- convex/rpcProviders.ts
- dao-orchestrator/src/lib.mjs
- dao-orchestrator/src/server.mjs
- dao-orchestrator/src/phases.mjs
- dao-orchestrator/src/capabilities.mjs
- dao-orchestrator/src/knowledge-graph.mjs
- dao-orchestrator/src/rpc-providers.mjs
- dao-orchestrator/src/governance-proposals.mjs
- repo-runner/src/server.mjs
- agent-api/src/server.mjs
- agent-api/src/codex-app-server.mjs
- agent-api/src/dao-tools-mcp.mjs
- agent-api/src/conversation-memory.mjs
- agent-api/src/dashboard-dsl.mjs
- agent-api/src/github-organization.mjs
- dashboard/catalog.json
- src/App.tsx
- src/components/bootstrap-sidebar.tsx
- src/components/dao-dashboard.tsx
- src/components/knowledge-graph-explorer.tsx

The existing tests under agent-api/test and dao-orchestrator/test are normative compatibility evidence for the first migration World.

## 29. Implementation milestones and status

This section is the execution ledger for the transformation. Milestones are intentionally small enough to test, review, report, and roll back independently. The legacy runtime remains usable until the relevant milestone's gate passes.

Rules for completing a milestone:

1. Add or retain an automated acceptance command for the milestone.
2. Run the milestone gate and all retained compatibility tests.
3. Write a concise report in `docs/implementation-reports/` containing scope, implementation notes, test evidence, known limitations, and rollback instructions.
4. Mark the milestone complete here only when its gate passes.
5. Commit the implementation, tests, report, and checkbox update together before starting the next milestone.

### Stage 0: freeze and prove the baseline

- [x] **M0A — Executable baseline contract.** Add repo-runner HTTP boundary tests and one root command that runs the frontend build/typecheck, agent-api tests, dao-orchestrator tests, repo-runner tests, and Compose validation. Gate: the command passes from a clean checkout and preserves the 32 agent-api and 34 dao-orchestrator tests. Report: `docs/implementation-reports/M0A-executable-baseline-contract.md`.
- [x] **M0B — Reproducible source-baseline bundle.** Record the source commit, resolved Compose configuration, image references/digests when available, Convex schema/function inventory, dashboard catalog, capability schemas, agent prompts, and eight-phase recipe in a deterministic hashed bundle identified as `qwatch.world.source-baseline@1`. Gate: two captures from the same checkout compare identically apart from explicitly declared runtime observations. Report: `docs/implementation-reports/M0B-reproducible-source-baseline.md`.
- [x] **M0C — Export, volume inventory, and restore rehearsal.** Add logical Convex export verification, named-volume/file hash inventory, snapshot metadata, golden-fixture selection, and a non-destructive restore verifier. Gate: fixture export/import preserves IDs, creation times, counts, references, and artifact bytes; the live-data path is documented and dry-runnable without mutating source volumes. Report: `docs/implementation-reports/M0C-export-inventory-restore.md`.

### Stage 1: introduce World identity around unchanged execution

- [x] **M1A — Core preservation records.** Implement persistent immutable objects, ordered events, capability/catalog records, World revisions, and atomic active pointers with schema and invariant tests. Gate: immutability, ordering, referential validation, and pointer rollback tests pass. Report: `docs/implementation-reports/M1A-core-preservation-records.md`.
- [x] **M1B — Wrapped Legacy World and forwarding router.** Register the current Compose stack as `qwatch.world.legacy-wrapped@1`, put a forwarding World Router in front of the Agent API, and correlate mirrored run/message/graph/dashboard/feedback events with a World ID. Gate: compatibility requests remain shape-equivalent while mirror lineage is complete for fixtures. Report: `docs/implementation-reports/M1B-wrapped-legacy-world-router.md`.

### Stage 2: establish immutable imported truth

- [x] **M2A — Logical Convex importer.** Import all 22 logical tables in dependency order with `legacyRef`, stable IDs, creation times, ordering, count reconciliation, and orphan reporting. Gate: export/import fixture reconciliation and projection lookup tests pass. Report: `docs/implementation-reports/M2A-logical-convex-importer.md`.
- [x] **M2B — Filesystem objects and secret migration.** Import analysis artifacts, graph cache, registered runner outputs, and rebuildable workspace inventory into content-addressed objects; migrate RPC secrets to opaque resource records. Gate: byte/hash mismatches emit explicit events, legacy paths resolve, and no endpoint appears in projections or logs. Report: `docs/implementation-reports/M2B-filesystem-objects-resources.md`.

### Stage 3: dual publication and projections

- [x] **M3 — Journal-first shadow publication.** Dual-publish current mutations into Core events/objects/native datasets, rebuild legacy Convex-shaped projections, and continuously compare representative reads. Gate: a journal rebuild matches golden legacy projections with no unexplained difference. Report: `docs/implementation-reports/M3-journal-shadow-projections.md`.

### Stage 4: Agent Broker

- [x] **M4A — Durable AgentRun wrapper.** Move Codex App Server ownership behind the Agent Broker and persist profile, resolved model/effort, World, thread/turn, input/output, tool, token, duration, and status lineage while preserving existing prompts and parsers. Gate: all current model-backed paths pass existing tests through recorded AgentRuns. Report: `docs/implementation-reports/M4A-durable-agent-run-wrapper.md`.
- [x] **M4B — Root routing, children, and recovery.** Materialize the Section 15 profiles, explicitly run the root as Sol medium, implement typed spawn/message/steer/await/interrupt coordination, and reconstruct waiting work after restart. Gate: fixture roots launch explicit Luna, Terra, and Sol children and one-shot thread recovery/compaction remains compatible. Report: `docs/implementation-reports/M4B-root-routing-children-recovery.md`.

### Stage 5: World Tool Gateway

- [x] **M5 — World-pinned dynamic tool catalog.** Import all 14 aliases and three internal schemas, resolve calls through the AgentRun's pinned World, journal native ToolRuns, scope credentials, and retain the legacy adapter. Gate: existing MCP tests pass, old runs retain their catalog, and a child in a successor World sees a newly added capability without broker restart. Report: `docs/implementation-reports/M5-world-pinned-dynamic-tool-catalog.md`.

### Stage 6: separate Fabric Plane

- [x] **M6A — Isolated rootless Fabric and Foundry gateway.** Add operator provisioning/validation, a separate rootless daemon and private control network, authenticated Fabric Gateway, mandatory resource/security bounds, World-pinned image-build and stack reconciliation tools, and deployment inspection. Gate: a Sol AgentRun can build and run an arbitrary userspace fixture without a Docker socket, Core credential, host bind, privileged container, host network, device, or directly published port. Report: `docs/implementation-reports/M6A-isolated-rootless-fabric-foundry.md`.
- [x] **M6B — Protected Fabric state and total-loss reconstruction.** Add Core-owned deployment/volume/snapshot records, protected registry and snapshot transfer interfaces, reconciliation from the active World, and complete loss/reconstruction drills. Gate: deletion of all Fabric containers/images/volumes cannot alter Core recovery data, and the prior World plus registered durable data reconstructs with matching identities and bytes. Report: `docs/implementation-reports/M6B-protected-fabric-recovery.md`.

### Stage 7: repository capability extraction

- [x] **M7 — Versioned repository runner interfaces.** Package the runner as the first Fabric stack; register checkout, workspace, profile, extraction, search, read, compile, facts, and Slither interfaces; publish runner artifacts into Core objects. Gate: pinned fixture outputs and safety bounds match the legacy runner and the container receives no Core or RPC credential. Report: `docs/implementation-reports/M7-versioned-repository-runner.md`.

### Stage 8: generic workflow execution

- [x] **M8A — Generic Run Engine and legacy recipe.** Implement WorkflowRun/StepRun/CapabilityRun state machines and encode the exact eight-phase order, skip gates, inputs, outputs, and immutable checkpoints as `qwatch.workflow.legacy-bootstrap@1`. Gate: state/invariant tests and exact recipe comparison pass. Report: `docs/implementation-reports/M8A-generic-run-engine-recipe.md`.
- [x] **M8B — Scheduler, retry, cancellation, and projections.** Add leases, stale-first recovery, publication fencing, bounded concurrency, restart/retry semantics, propagated cancellation, artifact registration, and live `daoRuns`/`runPhases` projections. Gate: death at every step boundary, corrupt checkpoint rebuild, late-worker fencing, and cancellation scenarios pass. Report: `docs/implementation-reports/M8B-scheduler-retry-projections.md`.

### Stage 9: domain-family cutovers

- [x] **M9A — RPC, chain, contract, and governance cells.** Cut over provider/resource handling, read-only RPC, snapshots, proxy/timelock/permission resolution, bytecode matching, Sourcify, and Tally verification one World binding at a time. Gate: deterministic chain fixtures, partial-warning behavior, allowlist rejection, secret redaction, and pointer rollback pass. Report: `docs/implementation-reports/M9A-rpc-chain-contract-governance-cells.md`.
- [x] **M9B — Analysis and graph cells.** Cut over fact composition, semantic validation, deterministic graph, job cache/enrichment/merge, monotonic publication, explorer, and graph questions. Gate: exact deterministic keys, bounded queries, uncertainty fallback, historical selection, and late-publication rejection pass. Report: `docs/implementation-reports/M9B-analysis-graph-cells.md`.
- [x] **M9C — Manifest, dashboard, learning, and conversation cells.** Cut over Manifest 1.3.0/diff/report/monitoring output, dashboard validation/hydration, feedback/input/learning, message continuity, compaction, and thread recovery. Gate: artifact bytes/schemas and all corresponding Section 25 scenarios pass with projection rebuildability. Report: `docs/implementation-reports/M9C-manifest-dashboard-learning-conversation-cells.md`.

### Stages 10–12: compatibility cutover and retirement

- [x] **M10 — Unchanged React and HTTP cutover.** Serve every Section 20 HTTP route through the World Router and every listed reactive read through compatibility projections without redesigning React. Gate: frontend build and all current user journeys/reactive updates pass against native-backed compatibility interfaces. Report: `docs/implementation-reports/M10-unchanged-react-http-cutover.md`.
- [x] **M11 — Shadow replay, activation, and rollback.** Replay representative Legacy and candidate Worlds, compare deterministic/model outputs under Section 25 rules, exercise failures and recovery, emit immutable conformance evidence, and atomically activate at event sequence `E`. Gate: staged readiness, existing-run pinning, one-event activation, drain, and pointer-only rollback pass. Report: `docs/implementation-reports/M11-shadow-replay-activation-rollback.md`.
- [x] **M12 — Seal the old runtime and prove completion.** Make legacy storage read-only, remove obsolete direct authority/caches/fixed runtime assumptions, retain wrapped images/data/prompts/schemas, and run the full completion suite including Core/Fabric disaster drills and run-local self-extension. Gate: every item in Sections 25 and 26 passes and `qwatch.world.legacy-wrapped@1` remains recoverable. Report: `docs/implementation-reports/M12-runtime-seal-completion.md`.
