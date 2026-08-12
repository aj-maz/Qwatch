# M9B — Analysis and graph cells

## Scope

This milestone extracts fact composition, semantic validation, deterministic graph construction, content-addressed partition/cache/enrichment/merge, bounded snapshot writing, monotonic publication, compatibility query/explorer reads, and exact-key graph-question support into independent World-pinned capabilities.

## Implementation

- Published `@2` successors for two analysis and ten graph cells, retaining every earlier adapter/capability record.
- Retained the deterministic graph builder's exact protocol, repository, source, package, contract, function, role, inheritance, authorization, and finding key rules.
- Added strict annotation filtering against supplied immutable node/edge keys, confidence range, and evidence basis.
- Added an immutable exact-input GraphJob cache that rejects conflicting output for a previously published input hash.
- Added explicit operational-uncertainty fallback for failed enrichment jobs without invalidating deterministic nodes or edges.
- Added a snapshot store with validated building records, 40/50/25 compatibility batches, content hashes, parent lineage, terminal failure, and completed-only reads.
- Enforced DAO publication ordering by run revision and deterministic/enriched stage rank. Late older snapshots remain explicitly selectable but cannot replace active knowledge.
- Added full-read caps, explorer bounds, 32-seed ceiling, totals/truncation signals, related-open-uncertainty selection, and explicit historical snapshot/run selection.
- Added graph-question filtering that discards invented keys and returns the smallest valid endpoint-complete supporting subgraph.
- Created twelve successive one-binding Worlds plus tool catalog `@7`, where only `knowledge_graph_query` changes to `qwatch.graph.query@2`; activated final `qwatch.world.m9b.tool.knowledge-graph-query@1` by compare-and-swap.
- Added `docs/graph-cell-operations.md` for cache, publication, historical-read, query, and rollback procedures.

## Test evidence

The retained and new graph tests prove exact deterministic relationships, bounded content-addressed jobs, selective invalidation when one repository commit changes, rejection of dangling/unsupported semantic claims, uncertainty fallback, immutable cache conflict rejection, 40/50/25 batching, failed-snapshot exclusion, revision/stage monotonicity, explicit historical selection, explorer caps/totals/truncation, invented-key filtering, and semantic confidence/basis validation.

The Core test publishes the complete 13-revision M9B chain twice, verifies idempotence, proves each domain revision changes one capability binding, verifies catalog `@7` changes only `knowledge_graph_query`, and exercises pointer rollback/restore.

Focused results: DAO orchestrator 45/45 passed. Core 37 runnable tests passed, zero failed, with three PostgreSQL-gated tests skipped (certified separately during M8B). Live Core contains 13 M9B Worlds, and public readiness returned HTTP 200 on `qwatch.world.m9b.tool.knowledge-graph-query@1` with healthy mirror and ready Agent Broker.

Full retained baseline:

~~~text
npm run test:baseline
~~~

Result: build, migration/replay, Core, Agent API, DAO orchestrator, repository runner, Fabric Gateway, Fabric isolation, and Compose validation passed.

## Known limitations

- The compatibility Convex writer remains the physical backing for current reactive graph reads until M10; M9B establishes the independently versioned semantics, ordering, and query contracts.
- The in-process candidate cache is the conformance implementation. Durable cache objects remain the existing content-addressed artifact files until the dataset binding is switched during final cutover.
- Graph-question model invocation/conversation persistence is retained in the current chat path; M9B extracts exact-key filtering and supporting-subgraph semantics, while M9C handles conversation datasets.

## Rollback

Compare-and-swap to the direct parent World for the alias only, or to final M9A World `qwatch.world.m9a.tool.05-governance-proposal-read@1` for the whole family. Restore matching service images when code rollback is needed. Preserve all graph snapshots, jobs, cache outputs, uncertainty evidence, catalog versions, Worlds, and events.
