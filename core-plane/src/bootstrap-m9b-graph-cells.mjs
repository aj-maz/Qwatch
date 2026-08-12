import { M9A_WORLD_ID } from "./bootstrap-m9a-domain-cells.mjs";

export const M9B_CELLS = Object.freeze([
  { key: "analysisFactCompose", id: "qwatch.analysis.fact-compose", interface: "analysis.facts.compose", implementation: "graph-cells.mjs#composeFactGraph" },
  { key: "analysisSemanticAnnotations", id: "qwatch.analysis.semantic-annotations", interface: "analysis.annotations.validate", implementation: "graph-cells.mjs#validateSemanticAnnotations" },
  { key: "graphDeterministicSeed", id: "qwatch.graph.deterministic-seed", interface: "graph.seed.build", implementation: "knowledge-graph.mjs#buildSeedGraph" },
  { key: "graphPartitionPlanner", id: "qwatch.graph.partition-planner", interface: "graph.jobs.plan", implementation: "knowledge-graph.mjs#createGraphEnrichmentJobs" },
  { key: "graphSemanticEnrichment", id: "qwatch.graph.semantic-enrichment", interface: "graph.jobs.enrich", implementation: "graph-cells.mjs#mergeEnrichmentOrUncertainty" },
  { key: "graphJobCache", id: "qwatch.graph.job-cache", interface: "graph.cache.exactInput", implementation: "graph-cells.mjs#GraphJobCache" },
  { key: "graphMergeValidate", id: "qwatch.graph.merge-validate", interface: "graph.patch.mergeValidate", implementation: "knowledge-graph.mjs#mergeGraphEnrichmentPatches" },
  { key: "graphSnapshotWriter", id: "qwatch.graph.snapshot-writer", interface: "graph.snapshot.write", implementation: "graph-cells.mjs#GraphSnapshotStore.write" },
  { key: "graphAtomicPublisher", id: "qwatch.graph.atomic-publisher", interface: "graph.snapshot.publish", implementation: "graph-cells.mjs#GraphSnapshotStore.publish" },
  { key: "graphQuery", id: "qwatch.graph.query", interface: "graph.query", implementation: "graph-cells.mjs#GraphSnapshotStore.full" },
  { key: "graphExplorer", id: "qwatch.graph.explorer", interface: "graph.explore", implementation: "graph-cells.mjs#GraphSnapshotStore.explore" },
  { key: "graphQuestionAgent", id: "qwatch.graph.question-agent", interface: "graph.question.filter", implementation: "graph-cells.mjs#filterGraphQuestionAnswer" },
].map((cell) => Object.freeze({ ...cell, version: "2" })));

const CREATED_AT = "2026-08-12T00:00:00.000Z";
const optional = async (read) => { try { return await read(); } catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; } };
const slug = (key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
export const M9B_CELL_WORLD_IDS = Object.freeze(M9B_CELLS.map((cell, index) => `qwatch.world.m9b.${String(index + 1).padStart(2, "0")}-${slug(cell.key)}@1`));
export const M9B_WORLD_ID = "qwatch.world.m9b.tool.knowledge-graph-query@1";

export async function bootstrapM9bGraphCells(store) {
  let parentWorldId = M9A_WORLD_ID; const worlds = [];
  for (let index = 0; index < M9B_CELLS.length; index += 1) {
    const cell = M9B_CELLS[index];
    const manifest = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: cell.id, version: cell.version, interfaces: [cell.interface], implementation: cell.implementation, policies: { worldPinned: true, contentAddressed: ["graphPartitionPlanner", "graphJobCache"].includes(cell.key), exactKeys: ["analysisSemanticAnnotations", "graphMergeValidate", "graphQuestionAgent"].includes(cell.key), boundedReads: ["graphQuery", "graphExplorer"].includes(cell.key), monotonicPromotion: cell.key === "graphAtomicPublisher" } }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "m9b-graph-cell", cell: cell.id } });
    if (!(await optional(() => store.getCatalogVersion("capability", cell.id, cell.version)))) await store.publishCatalogVersion({ kind: "capability", id: cell.id, version: cell.version, lifecycleState: "active", manifestObjectId: manifest.objectId, createdAt: CREATED_AT, metadata: { interface: cell.interface, implementation: cell.implementation } });
    const parent = await store.getWorldRevision(parentWorldId); const worldRevisionId = M9B_CELL_WORLD_IDS[index]; let world = await optional(() => store.getWorldRevision(worldRevisionId)); let created = false;
    if (!world) { world = await store.createWorldRevision({ ...parent, worldRevisionId, parentWorldRevisionId: parentWorldId, capabilityBindings: { ...parent.capabilityBindings, [cell.key]: { id: cell.id, version: cell.version } }, createdAt: CREATED_AT }); await store.appendEvent({ eventId: `bootstrap-m9b-world-${String(index + 1).padStart(2, "0")}-created`, eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId, actor: { kind: "migration", milestone: "M9B" }, correlationId: "bootstrap-m9b-graph-cells", occurredAt: CREATED_AT, recordedAt: CREATED_AT, provenance: { changedBinding: cell.key } }); created = true; }
    worlds.push({ world, cell, created }); parentWorldId = worldRevisionId;
  }

  const parent = await store.getWorldRevision(parentWorldId); const [catalogId, priorVersion] = parent.toolCatalogVersion.split("@"); const priorRecord = await store.getCatalogVersion("tool-catalog", catalogId, priorVersion); const priorObject = await store.getObject(priorRecord.manifestObjectId); const catalog = JSON.parse(priorObject.bytes.toString("utf8"));
  catalog.version = "7"; const tool = catalog.publicTools.find((entry) => entry.name === "knowledge_graph_query"); const graphCell = M9B_CELLS.find((cell) => cell.key === "graphQuery"); tool.binding = { ...tool.binding, capabilityId: graphCell.id, version: graphCell.version };
  const catalogObject = await store.putObject({ bytes: `${JSON.stringify(catalog, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "m9b-tool-catalog", changedAlias: "knowledge_graph_query" } });
  if (!(await optional(() => store.getCatalogVersion("tool-catalog", catalogId, "7")))) await store.publishCatalogVersion({ kind: "tool-catalog", id: catalogId, version: "7", lifecycleState: "active", manifestObjectId: catalogObject.objectId, createdAt: CREATED_AT, metadata: { milestone: "M9B", changedAlias: "knowledge_graph_query" } });
  let world = await optional(() => store.getWorldRevision(M9B_WORLD_ID)); let created = false;
  if (!world) { world = await store.createWorldRevision({ ...parent, worldRevisionId: M9B_WORLD_ID, parentWorldRevisionId: parentWorldId, toolCatalogVersion: `${catalogId}@7`, capabilityBindings: { ...parent.capabilityBindings, "tool.knowledge_graph_query": { id: graphCell.id, version: graphCell.version } }, createdAt: CREATED_AT }); await store.appendEvent({ eventId: "bootstrap-m9b-tool-world-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: M9B_WORLD_ID, actor: { kind: "migration", milestone: "M9B" }, correlationId: "bootstrap-m9b-graph-cells", occurredAt: CREATED_AT, recordedAt: CREATED_AT, provenance: { changedToolAlias: "knowledge_graph_query" } }); created = true; }
  worlds.push({ world, created, alias: "knowledge_graph_query" });
  const active = await store.getActiveWorld({ kind: "installation" }); let activated = false;
  if (active?.worldRevisionId === M9A_WORLD_ID) { await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M9B_WORLD_ID, expectedCurrent: M9A_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M9B" } }); await store.appendEvent({ eventId: "bootstrap-m9b-world-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: M9B_WORLD_ID, actor: { kind: "migration", milestone: "M9B" }, correlationId: "bootstrap-m9b-graph-cells", occurredAt: CREATED_AT, recordedAt: CREATED_AT }); activated = true; }
  return { worlds, world, activated };
}
