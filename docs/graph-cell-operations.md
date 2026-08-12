# Analysis and graph cell operations

M9B activates `qwatch.world.m9b.tool.knowledge-graph-query@1`, after twelve one-binding domain revisions and one progressive `knowledge_graph_query` catalog revision. M9A remains the full-family rollback World.

## Build and cache

The deterministic seed owns exact protocol/repository/source/package/contract/function/role/inheritance/authorization/finding keys. The partition planner hashes the complete bounded input for each repository revision and protocol-integration job. Cache reuse requires the exact 64-character input hash; publishing different output for the same hash is rejected.

Semantic patches may reference only supplied keys, valid kinds, confidence in zero through one, and a nonempty evidence basis. A failed semantic job becomes an open `enrichment_job_failed` uncertainty linked to its input hash and known related keys. It never invalidates the deterministic seed.

## Snapshot publication

Snapshots start as building and are written in compatibility batches of 40 nodes, 50 edges, and 25 uncertainties. Only validated completed snapshots are selectable. Within a run, the most recently completed stage is active. At DAO scope, a higher run revision wins; for the same revision, enriched outranks deterministic. A late older publication remains available by explicit snapshot/run selection but cannot displace newer active knowledge.

Failed/building snapshots are never returned as published data. Content hash, counts, parent snapshot, source revision, run revision, and stage remain attached to the snapshot lineage.

## Query and question bounds

Full compatibility reads cap at 3,000 nodes, 6,000 edges, and 1,000 uncertainties. Explorer reads clamp to 10–120 nodes and 10–300 edges, consider at most 32 initial seeds, accept at most 80 explicit node keys, and return totals plus a truncation flag. Only open uncertainties related to the selected subgraph are returned.

Graph-question answers are filtered against the immutable selected snapshot. Invented node/edge keys are discarded; accepted edges pull in their exact endpoints; Markdown is capped at 20,000 characters. Persist the answer with the explicit snapshot ID so later active-graph promotion cannot change its evidence.

## Verification and rollback

Run `node --test dao-orchestrator/test/knowledge-graph.test.mjs dao-orchestrator/test/graph-cells.test.mjs` for key, partition, cache, uncertainty, publication, query, and question invariants. Run `node --test core-plane/test/bootstrap-m9b-graph-cells.test.mjs` for World/catalog ancestry and pointer rollback. Run `npm run test:baseline` before activation.

Rollback the last alias to its direct parent, or compare-and-swap the installation pointer to `qwatch.world.m9a.tool.05-governance-proposal-read@1` for the full M9B family. Keep all snapshot objects, catalog versions, Worlds, and events immutable.
