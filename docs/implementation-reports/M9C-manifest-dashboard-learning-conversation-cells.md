# M9C — Manifest, dashboard, learning, and conversation cells

## Scope

This milestone extracts Manifest 1.3/diff/report/monitoring publication, dashboard validation/versioning/hydration, administrator input and all feedback/learning lifecycles, and conversation/message continuity, compaction, and recovery into independently versioned World bindings with rebuildable compatibility projections.

## Implementation

- Added Manifest 1.3 assembly over pinned run evidence, retained strict validation and five-kind diffing, derived the exact four monitoring event topics plus unique privileged selectors, and rendered deterministic human-readable report bytes.
- Registered manifest, diff, and report as separately hashed/media-typed immutable artifacts; added revision-monotonic DAO promotion, historical publication lookup, and active-pointer projection rebuild.
- Wrapped the existing five-component/five-dataset/seven-feedback dashboard catalog and validator in append-only dashboard versioning, latest-run selection, dataset hydration, and projection rebuild.
- Added strict feedback target/schema/evidence validation for all seven capabilities, atomic input-request answering, dismissal/expiry, derived attention state, the exact feedback-to-learning map, pending review, and approved-only active learning.
- Added scoped conversation/message records with newest-50/newest-100 compatibility ordering, append-before-model failure retention, bounded continuity, eight-turn compaction with thread-epoch rotation, and exactly-one thread recovery attempt per epoch.
- Corrected candidate message ordering to normalize numeric and ISO timestamps; the gate caught the lexicographic ordering defect before activation.
- Published 23 immutable `@2` capability successors and a 23-revision direct-parent World chain; activated final `qwatch.world.m9c.23-conversation-thread-recovery@1` by compare-and-swap.
- Added `docs/product-cell-operations.md` with artifact, lifecycle, ordering, recovery, rebuild, and rollback rules.

## Test evidence

Section 25 product scenarios covered here pass:

- exactly-once persisted-thread recovery and compaction at eight successful turns;
- user message retention when the assistant turn fails;
- dashboard generation/regeneration, strict catalog acceptance/rejection, latest selection, hydration, and rebuild;
- all seven feedback capability schemas/targets and the exact learning map;
- input request answer, dismissal, and expiry;
- learning proposal approval/rejection with approved-only active behavior;
- Manifest 1.3 validation, deterministic report/diff bytes and hashes, monitoring topics/selectors, historical downloads, late-publication rejection, and pointer rebuild.

The focused artifact/product gate passed 5/5. Full Agent API and DAO orchestrator suites passed. Core passed 38 runnable tests with zero failures and three PostgreSQL-gated skips already certified on fresh databases. The Core World test published the 23-revision chain twice, proved idempotence and one-binding ancestry, and exercised pointer rollback/restore. Live Core reports 23 M9C Worlds and HTTP 200 readiness on the final World with healthy mirror and ready Agent Broker.

Full retained baseline:

~~~text
npm run test:baseline
~~~

Result: build, migration/replay, Core, Agent API, DAO orchestrator, repository runner, Fabric Gateway, Fabric isolation, and Compose validation passed.

## Known limitations

- Compatibility HTTP and reactive reads still use the current Agent API/Convex physical paths. M9C establishes the native semantics and rebuild contracts; M10 performs unchanged-client routing.
- The conformance stores are in-process reference implementations. Existing durable Convex datasets remain authoritative until their M10 projection bindings switch, while Core already preserves mirrored events/objects.
- Dashboard composer, feedback interpreter, and compactor model prompts stay on their frozen Sol-medium AgentRun profiles; M11 compares model outputs by schema/evidence rather than byte equality.

## Rollback

Compare-and-swap to a direct parent to revert one product cell, or to final M9B `qwatch.world.m9b.tool.knowledge-graph-query@1` for the entire family. Restore matching images if needed. Preserve every product artifact/event, dashboard version, feedback record, request, proposal, learning, message, World, and catalog version.
