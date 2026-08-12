import { createHash } from "node:crypto";

import { mergeGraphEnrichmentPatches, validateKnowledgeGraph } from "./knowledge-graph.mjs";

const clone = (value) => structuredClone(value);
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const rank = (stage) => stage === "enriched" ? 2 : stage === "deterministic" ? 1 : 0;

export function composeFactGraph({ repositoryFacts = {}, permissions = {}, contracts = [] }) {
  const functions = [...(repositoryFacts.functions ?? [])];
  const roles = [...(repositoryFacts.roles ?? []), ...(permissions.roles ?? [])];
  const callEdges = contracts.filter((contract) => contract.proxy?.implementation).map((contract) => ({ from: contract.address, to: contract.proxy.implementation, relation: "proxy_delegates_to", chainId: contract.chainId }));
  return { schemaVersion: "dao-facts-v1", contracts: clone(contracts), functions, roles, owners: clone(permissions.owners ?? []), callEdges, warnings: [...new Set([...(repositoryFacts.warnings ?? []), ...(permissions.warnings ?? [])])] };
}

export function validateSemanticAnnotations({ graph, annotations }) {
  const nodeKeys = new Set(graph.nodes.map((node) => node.key)); const edgeKeys = new Set(graph.edges.map((edge) => edge.key));
  const accepted = []; const rejected = [];
  for (const annotation of annotations ?? []) {
    const validKey = (annotation.targetKind === "node" && nodeKeys.has(annotation.targetKey)) || (annotation.targetKind === "edge" && edgeKeys.has(annotation.targetKey));
    const validEvidence = Number.isFinite(annotation.confidence) && annotation.confidence >= 0 && annotation.confidence <= 1 && typeof annotation.basis === "string" && annotation.basis.trim().length > 0;
    (validKey && validEvidence ? accepted : rejected).push(clone(annotation));
  }
  return { accepted, rejected };
}

export class GraphJobCache {
  constructor() { this.outputs = new Map(); }
  resolve(inputHash) { return this.outputs.has(inputHash) ? clone(this.outputs.get(inputHash)) : null; }
  publish(inputHash, output) {
    if (!/^[0-9a-f]{64}$/.test(inputHash)) throw new Error("invalid_graph_input_hash");
    const existing = this.outputs.get(inputHash);
    if (existing && hash(existing) !== hash(output)) throw new Error("conflicting_graph_cache_output");
    if (!existing) this.outputs.set(inputHash, clone(output));
    return this.resolve(inputHash);
  }
}

export class GraphSnapshotStore {
  constructor() { this.snapshots = new Map(); this.activeByRun = new Map(); this.activeByDao = new Map(); }

  write({ snapshotId, daoId, runId, revision, stage, graph, parentSnapshotId = null }) {
    if (this.snapshots.has(snapshotId)) throw new Error("duplicate_graph_snapshot");
    validateKnowledgeGraph(graph);
    const batches = { nodes: [], edges: [], uncertainties: [] };
    for (let index = 0; index < graph.nodes.length; index += 40) batches.nodes.push(graph.nodes.slice(index, index + 40));
    for (let index = 0; index < graph.edges.length; index += 50) batches.edges.push(graph.edges.slice(index, index + 50));
    for (let index = 0; index < graph.uncertainties.length; index += 25) batches.uncertainties.push(graph.uncertainties.slice(index, index + 25));
    const record = { snapshotId, daoId, runId, revision, stage, parentSnapshotId, status: "building", graph: clone(graph), contentHash: hash(graph), batches, active: false };
    this.snapshots.set(snapshotId, record); return clone(record);
  }

  fail(snapshotId, error) { const record = this.snapshots.get(snapshotId); if (record?.status === "building") { record.status = "failed"; record.error = String(error).slice(0, 2_000); } return clone(record); }

  publish(snapshotId) {
    const record = this.snapshots.get(snapshotId); if (!record || record.status !== "building") throw new Error("graph_snapshot_not_publishable");
    record.status = "completed"; record.active = true;
    const priorRun = this.snapshots.get(this.activeByRun.get(record.runId)); if (priorRun) priorRun.active = false;
    this.activeByRun.set(record.runId, snapshotId);
    const current = this.snapshots.get(this.activeByDao.get(record.daoId));
    const promoted = !current || record.revision > current.revision || (record.revision === current.revision && rank(record.stage) >= rank(current.stage));
    if (promoted) this.activeByDao.set(record.daoId, snapshotId);
    return { snapshot: clone(record), promoted };
  }

  select({ daoId, runId, snapshotId } = {}) {
    const id = snapshotId ?? (runId ? this.activeByRun.get(runId) : this.activeByDao.get(daoId));
    const record = this.snapshots.get(id);
    if (!record || record.status !== "completed" || (daoId && record.daoId !== daoId) || (runId && record.runId !== runId)) return null;
    return clone(record);
  }

  full(input) {
    const selected = this.select(input); if (!selected) return null;
    const nodes = selected.graph.nodes.slice(0, 3_000); const edges = selected.graph.edges.slice(0, 6_000); const uncertainties = selected.graph.uncertainties.slice(0, 1_000);
    return { snapshot: selected, nodes, edges, uncertainties, totals: { nodes: selected.graph.nodes.length, edges: selected.graph.edges.length, uncertainties: selected.graph.uncertainties.length }, truncated: nodes.length < selected.graph.nodes.length || edges.length < selected.graph.edges.length || uncertainties.length < selected.graph.uncertainties.length };
  }

  explore(input = {}) {
    const selected = this.select(input); if (!selected) return null; const graph = selected.graph;
    const maxNodes = Math.max(10, Math.min(120, Math.floor(input.maxNodes ?? 80))); const maxEdges = Math.max(10, Math.min(300, Math.floor(input.maxEdges ?? 180)));
    const requested = new Set((input.nodeKeys ?? []).slice(0, 80)); const needle = input.query?.trim().toLowerCase();
    let seeds = graph.nodes.filter((node) => (!input.kind || node.kind === input.kind) && (requested.has(node.key) || (!needle && requested.size === 0) || (needle && `${node.key}\n${node.label}\n${node.summary ?? ""}`.toLowerCase().includes(needle))));
    seeds = seeds.sort((a, b) => a.key.localeCompare(b.key)).slice(0, Math.min(32, maxNodes)); const keys = new Set(seeds.map((node) => node.key)); const edges = [];
    for (const edge of graph.edges) { if (edges.length >= maxEdges) break; if (!keys.has(edge.fromKey) && !keys.has(edge.toKey)) continue; if (keys.size >= maxNodes && (!keys.has(edge.fromKey) || !keys.has(edge.toKey))) continue; edges.push(edge); keys.add(edge.fromKey); keys.add(edge.toKey); }
    const nodes = graph.nodes.filter((node) => keys.has(node.key)).slice(0, maxNodes); const finalKeys = new Set(nodes.map((node) => node.key));
    return { snapshot: selected, nodes: clone(nodes), edges: clone(edges.filter((edge) => finalKeys.has(edge.fromKey) && finalKeys.has(edge.toKey))), uncertainties: clone(graph.uncertainties.filter((item) => item.status === "open" && item.relatedNodeKeys.some((key) => finalKeys.has(key))).slice(0, 50)), totals: { nodes: graph.nodes.length, edges: graph.edges.length }, truncated: seeds.length >= 32 || keys.size > nodes.length };
  }
}

export function mergeEnrichmentOrUncertainty(seed, { patches = [], failures = [] } = {}) {
  return mergeGraphEnrichmentPatches(seed, patches, failures.map((failure) => ({ key: `enrichment_job_failed:${failure.inputHash}`, kind: "enrichment_job_failed", summary: String(failure.error).slice(0, 2_000), confidence: 1, evidence: [{ kind: "pipeline", ref: `job:${failure.inputHash}`, basis: failure.classification ?? "failure" }], relatedNodeKeys: failure.relatedNodeKeys ?? [], recommendedAction: "Retry the exact content-addressed job." })));
}

export function filterGraphQuestionAnswer({ graph, answer }) {
  const nodes = new Map(graph.nodes.map((node) => [node.key, node])); const edges = new Map(graph.edges.map((edge) => [edge.key, edge]));
  const acceptedNodeKeys = [...new Set(answer.nodeKeys ?? [])].filter((key) => nodes.has(key)).slice(0, 120);
  const acceptedEdgeKeys = [...new Set(answer.edgeKeys ?? [])].filter((key) => edges.has(key)).slice(0, 300);
  for (const key of acceptedEdgeKeys) { const edge = edges.get(key); if (!acceptedNodeKeys.includes(edge.fromKey)) acceptedNodeKeys.push(edge.fromKey); if (!acceptedNodeKeys.includes(edge.toKey)) acceptedNodeKeys.push(edge.toKey); }
  const nodeSet = new Set(acceptedNodeKeys.slice(0, 120));
  return { markdown: typeof answer.markdown === "string" ? answer.markdown.slice(0, 20_000) : "", nodeKeys: [...nodeSet], edgeKeys: acceptedEdgeKeys.filter((key) => { const edge = edges.get(key); return nodeSet.has(edge.fromKey) && nodeSet.has(edge.toKey); }), nodes: [...nodeSet].map((key) => clone(nodes.get(key))), edges: acceptedEdgeKeys.map((key) => edges.get(key)).filter((edge) => edge && nodeSet.has(edge.fromKey) && nodeSet.has(edge.toKey)).map((edge) => clone(edge)) };
}
