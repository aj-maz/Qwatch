import assert from "node:assert/strict";
import test from "node:test";

import { filterGraphQuestionAnswer, GraphJobCache, GraphSnapshotStore, mergeEnrichmentOrUncertainty, validateSemanticAnnotations } from "../src/graph-cells.mjs";

const evidence = [{ kind: "fixture", ref: "graph:test", basis: "deterministic fixture" }];
function graph(size = 4) {
  const nodes = Array.from({ length: size }, (_, index) => ({ key: `risk:${String(index).padStart(3, "0")}`, kind: "risk", label: `Risk ${index}`, summary: index % 2 ? "governance" : "upgrade", confidence: 1, origin: "deterministic", evidence }));
  const edges = nodes.slice(1).map((node, index) => ({ key: `edge:${String(index).padStart(3, "0")}`, fromKey: nodes[index].key, toKey: node.key, relation: "affects", confidence: 1, origin: "deterministic", evidence }));
  return { schemaVersion: "qwatch-knowledge-graph-v1", sourceRevisionHash: "a".repeat(64), summary: "fixture", nodes, edges, uncertainties: [] };
}

test("graph cache is exact-input immutable and failed enrichment becomes open uncertainty", () => {
  const cache = new GraphJobCache(); const inputHash = "b".repeat(64);
  assert.equal(cache.resolve(inputHash), null);
  assert.deepEqual(cache.publish(inputHash, { nodes: ["risk:000"] }), { nodes: ["risk:000"] });
  assert.throws(() => cache.publish(inputHash, { nodes: ["risk:001"] }), /conflicting/);
  const merged = mergeEnrichmentOrUncertainty(graph(), { failures: [{ inputHash, error: "agent timed out", relatedNodeKeys: ["risk:000"] }] });
  assert.equal(merged.nodes.length, 4); assert.equal(merged.uncertainties[0].status, "open"); assert.equal(merged.uncertainties[0].relatedNodeKeys[0], "risk:000");
});

test("snapshot publication is monotonic while explicit historical selection remains available", () => {
  const store = new GraphSnapshotStore();
  const current = store.write({ snapshotId: "snapshot-r2-deterministic", daoId: "dao-1", runId: "run-2", revision: 2, stage: "deterministic", graph: graph() });
  assert.deepEqual(current.batches.nodes.map((batch) => batch.length), [4]); assert.equal(store.publish(current.snapshotId).promoted, true);
  const late = store.write({ snapshotId: "snapshot-r1-enriched", daoId: "dao-1", runId: "run-1", revision: 1, stage: "enriched", graph: graph() });
  assert.equal(store.publish(late.snapshotId).promoted, false);
  assert.equal(store.select({ daoId: "dao-1" }).snapshotId, current.snapshotId);
  assert.equal(store.select({ daoId: "dao-1", snapshotId: late.snapshotId }).snapshotId, late.snapshotId);
  const enriched = store.write({ snapshotId: "snapshot-r2-enriched", daoId: "dao-1", runId: "run-2", revision: 2, stage: "enriched", graph: graph(), parentSnapshotId: current.snapshotId });
  assert.equal(store.publish(enriched.snapshotId).promoted, true); assert.equal(store.select({ daoId: "dao-1" }).snapshotId, enriched.snapshotId);
  const failed = store.write({ snapshotId: "snapshot-r3-failed", daoId: "dao-1", runId: "run-3", revision: 3, stage: "deterministic", graph: graph() });
  store.fail(failed.snapshotId, "write failed"); assert.equal(store.select({ snapshotId: failed.snapshotId }), null);
});

test("explorer and graph-question results are bounded to exact immutable keys", () => {
  const store = new GraphSnapshotStore(); const large = graph(160);
  store.write({ snapshotId: "snapshot-large", daoId: "dao-1", runId: "run-large", revision: 1, stage: "enriched", graph: large }); store.publish("snapshot-large");
  const explored = store.explore({ runId: "run-large", maxNodes: 10_000, maxEdges: 10_000 });
  assert.ok(explored.nodes.length <= 120); assert.ok(explored.edges.length <= 300); assert.equal(explored.truncated, true); assert.deepEqual(explored.totals, { nodes: 160, edges: 159 });
  const answer = filterGraphQuestionAnswer({ graph: large, answer: { markdown: "Supported answer", nodeKeys: ["risk:000", "invented"], edgeKeys: ["edge:000", "invented-edge"] } });
  assert.deepEqual(answer.nodeKeys.sort(), ["risk:000", "risk:001"]); assert.deepEqual(answer.edgeKeys, ["edge:000"]); assert.equal(JSON.stringify(answer).includes("invented"), false);
});

test("semantic annotations accept only existing keys with confidence and evidence basis", () => {
  const value = graph();
  const result = validateSemanticAnnotations({ graph: value, annotations: [
    { targetKind: "node", targetKey: "risk:000", confidence: 0.8, basis: "fixture" },
    { targetKind: "node", targetKey: "invented", confidence: 1, basis: "guess" },
    { targetKind: "edge", targetKey: "edge:000", confidence: 2, basis: "invalid confidence" },
  ] });
  assert.equal(result.accepted.length, 1); assert.equal(result.rejected.length, 2);
});
