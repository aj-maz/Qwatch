import { v } from "convex/values";

import { mutation, query } from "./_generated/server";

declare const process: { env: Record<string, string | undefined> };

const graphOrigin = v.union(v.literal("deterministic"), v.literal("agent"));

const graphNode = v.object({
  key: v.string(),
  kind: v.string(),
  label: v.string(),
  summary: v.optional(v.string()),
  confidence: v.number(),
  origin: graphOrigin,
  evidence: v.array(v.any()),
  properties: v.optional(v.any()),
});

const graphEdge = v.object({
  key: v.string(),
  fromKey: v.string(),
  toKey: v.string(),
  relation: v.string(),
  label: v.optional(v.string()),
  confidence: v.number(),
  origin: graphOrigin,
  evidence: v.array(v.any()),
  properties: v.optional(v.any()),
});

const graphUncertainty = v.object({
  key: v.string(),
  kind: v.string(),
  summary: v.string(),
  confidence: v.number(),
  evidence: v.array(v.any()),
  relatedNodeKeys: v.array(v.string()),
  recommendedAction: v.optional(v.string()),
  status: v.union(v.literal("open"), v.literal("resolved"), v.literal("dismissed")),
});

function requireServiceToken(token: string) {
  const expected = process.env.DAO_SERVICE_TOKEN;
  if (!expected || token !== expected) throw new Error("Unauthorized graph service request");
}

async function requireOwnedRun(ctx: any, token: string, runId: any, workerId: string) {
  requireServiceToken(token);
  const run = await ctx.db.get(runId);
  if (!run || run.workerId !== workerId) throw new Error("Run lease is not owned by this graph worker");
  return run;
}

async function publishedSnapshot(ctx: any, runId: any) {
  const active = await ctx.db
    .query("graphSnapshots")
    .withIndex("by_run_and_active", (q: any) => q.eq("runId", runId).eq("active", true))
    .order("desc")
    .first();
  if (active?.status === "completed") return active;
  const snapshots = await ctx.db.query("graphSnapshots").withIndex("by_run", (q: any) => q.eq("runId", runId)).order("desc").collect();
  return snapshots.find((snapshot: any) => snapshot.status === "completed") ?? null;
}

async function publishedDaoSnapshot(ctx: any, daoId: any, runId?: any) {
  if (runId) {
    const run = await ctx.db.get(runId);
    if (!run || run.daoId !== daoId) return null;
    return await publishedSnapshot(ctx, runId);
  }
  const dao = await ctx.db.get(daoId);
  if (!dao) return null;
  if (dao.activeGraphSnapshotId) {
    const active = await ctx.db.get(dao.activeGraphSnapshotId);
    if (active?.daoId === daoId && active.status === "completed") return active;
  }
  const snapshots = await ctx.db.query("graphSnapshots").withIndex("by_dao", (q: any) => q.eq("daoId", daoId)).order("desc").collect();
  return snapshots.find((snapshot: any) => snapshot.status === "completed") ?? null;
}

async function snapshotDocuments(ctx: any, snapshot: any) {
  const [nodes, edges, uncertainties] = await Promise.all([
    ctx.db.query("graphNodes").withIndex("by_snapshot", (q: any) => q.eq("snapshotId", snapshot._id)).take(3_000),
    ctx.db.query("graphEdges").withIndex("by_snapshot", (q: any) => q.eq("snapshotId", snapshot._id)).take(6_000),
    ctx.db.query("graphUncertainties").withIndex("by_snapshot", (q: any) => q.eq("snapshotId", snapshot._id)).take(1_000),
  ]);
  return { nodes, edges, uncertainties };
}

export const getForRun = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const snapshot = await publishedSnapshot(ctx, runId);
    if (!snapshot) return null;
    const { nodes, edges, uncertainties } = await snapshotDocuments(ctx, snapshot);
    return {
      snapshot,
      nodes,
      edges,
      uncertainties,
      truncated: nodes.length < snapshot.nodeCount || edges.length < snapshot.edgeCount,
    };
  },
});

export const getForDao = query({
  args: { daoId: v.id("daos"), runId: v.optional(v.id("daoRuns")) },
  handler: async (ctx, { daoId, runId }) => {
    const snapshot = await publishedDaoSnapshot(ctx, daoId, runId);
    if (!snapshot) return null;
    const { nodes, edges, uncertainties } = await snapshotDocuments(ctx, snapshot);
    return {
      snapshot,
      nodes,
      edges,
      uncertainties,
      truncated: nodes.length < snapshot.nodeCount || edges.length < snapshot.edgeCount,
    };
  },
});

export const getSummary = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const snapshot = await publishedSnapshot(ctx, runId);
    if (!snapshot) return null;
    const { nodes, edges, uncertainties } = await snapshotDocuments(ctx, snapshot);
    const kindCounts: Record<string, number> = {};
    const relationCounts: Record<string, number> = {};
    for (const node of nodes) kindCounts[node.kind] = (kindCounts[node.kind] ?? 0) + 1;
    for (const edge of edges) relationCounts[edge.relation] = (relationCounts[edge.relation] ?? 0) + 1;
    return {
      snapshot,
      kindCounts,
      relationCounts,
      uncertaintyCount: uncertainties.filter((item: any) => item.status === "open").length,
      uncertainties: uncertainties.filter((item: any) => item.status === "open").slice(0, 20),
      concepts: nodes
        .filter((node: any) => node.origin === "agent" && !["function", "contract"].includes(node.kind))
        .sort((left: any, right: any) => right.confidence - left.confidence)
        .slice(0, 12)
        .map((node: any) => ({ key: node.key, kind: node.kind, label: node.label, summary: node.summary, confidence: node.confidence })),
    };
  },
});

export const getSummaryForDao = query({
  args: { daoId: v.id("daos"), runId: v.optional(v.id("daoRuns")) },
  handler: async (ctx, { daoId, runId }) => {
    const snapshot = await publishedDaoSnapshot(ctx, daoId, runId);
    if (!snapshot) return null;
    const { nodes, edges, uncertainties } = await snapshotDocuments(ctx, snapshot);
    const kindCounts: Record<string, number> = {};
    const relationCounts: Record<string, number> = {};
    for (const node of nodes) kindCounts[node.kind] = (kindCounts[node.kind] ?? 0) + 1;
    for (const edge of edges) relationCounts[edge.relation] = (relationCounts[edge.relation] ?? 0) + 1;
    return {
      snapshot,
      kindCounts,
      relationCounts,
      uncertaintyCount: uncertainties.filter((item: any) => item.status === "open").length,
      uncertainties: uncertainties.filter((item: any) => item.status === "open").slice(0, 20),
      concepts: nodes
        .filter((node: any) => node.origin === "agent" && !["function", "contract"].includes(node.kind))
        .sort((left: any, right: any) => right.confidence - left.confidence)
        .slice(0, 12)
        .map((node: any) => ({ key: node.key, kind: node.kind, label: node.label, summary: node.summary, confidence: node.confidence })),
    };
  },
});

export const listJobs = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const jobs = await ctx.db.query("graphJobs").withIndex("by_run", (q) => q.eq("runId", runId)).collect();
    return jobs.sort((left, right) => left.createdAt - right.createdAt);
  },
});

export const explore = query({
  args: {
    runId: v.id("daoRuns"),
    query: v.optional(v.string()),
    kind: v.optional(v.string()),
    nodeKeys: v.optional(v.array(v.string())),
    maxNodes: v.optional(v.number()),
    maxEdges: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const snapshot = await publishedSnapshot(ctx, args.runId);
    if (!snapshot) return null;

    const { nodes: allNodes, edges: allEdges, uncertainties } = await snapshotDocuments(ctx, snapshot);
    const maxNodes = Math.max(10, Math.min(120, Math.floor(args.maxNodes ?? 80)));
    const maxEdges = Math.max(10, Math.min(300, Math.floor(args.maxEdges ?? 180)));
    const requestedKeys = new Set((args.nodeKeys ?? []).slice(0, 80));
    const needle = args.query?.trim().toLowerCase();
    const matchingRelations = new Set(
      needle
        ? allEdges
            .filter((edge: any) => `${edge.relation}\n${edge.label ?? ""}`.toLowerCase().includes(needle))
            .flatMap((edge: any) => [edge.fromKey, edge.toKey])
        : [],
    );

    let seeds = allNodes.filter((node: any) => {
      if (args.kind && node.kind !== args.kind) return false;
      if (requestedKeys.has(node.key) || matchingRelations.has(node.key)) return true;
      if (!needle) return requestedKeys.size === 0;
      return `${node.key}\n${node.label}\n${node.summary ?? ""}`.toLowerCase().includes(needle);
    });

    if (!needle && requestedKeys.size === 0) {
      seeds = seeds.sort((left: any, right: any) => {
        const leftRank = left.kind === "protocol" ? 3 : left.origin === "agent" ? 2 : left.kind === "contract" ? 1 : 0;
        const rightRank = right.kind === "protocol" ? 3 : right.origin === "agent" ? 2 : right.kind === "contract" ? 1 : 0;
        return rightRank - leftRank || right.confidence - left.confidence;
      });
    }

    seeds = seeds.slice(0, Math.min(32, maxNodes));
    const selectedKeys = new Set(seeds.map((node: any) => node.key));
    const selectedEdges: any[] = [];
    for (const edge of allEdges) {
      if (selectedEdges.length >= maxEdges) break;
      if (!selectedKeys.has(edge.fromKey) && !selectedKeys.has(edge.toKey)) continue;
      if (selectedKeys.size >= maxNodes && (!selectedKeys.has(edge.fromKey) || !selectedKeys.has(edge.toKey))) continue;
      selectedEdges.push(edge);
      selectedKeys.add(edge.fromKey);
      selectedKeys.add(edge.toKey);
    }

    const nodes = allNodes.filter((node: any) => selectedKeys.has(node.key)).slice(0, maxNodes);
    const finalKeys = new Set(nodes.map((node: any) => node.key));
    const edges = selectedEdges.filter((edge: any) => finalKeys.has(edge.fromKey) && finalKeys.has(edge.toKey)).slice(0, maxEdges);
    return {
      snapshot,
      nodes,
      edges,
      query: args.query ?? null,
      uncertainties: uncertainties.filter((item: any) => item.status === "open" && item.relatedNodeKeys.some((key: string) => finalKeys.has(key))).slice(0, 50),
      truncated: allNodes.length < snapshot.nodeCount || allEdges.length < snapshot.edgeCount || seeds.length >= 32 || selectedKeys.size > nodes.length,
      totals: { nodes: snapshot.nodeCount, edges: snapshot.edgeCount },
    };
  },
});

export const exploreDao = query({
  args: {
    daoId: v.id("daos"),
    runId: v.optional(v.id("daoRuns")),
    query: v.optional(v.string()),
    kind: v.optional(v.string()),
    nodeKeys: v.optional(v.array(v.string())),
    maxNodes: v.optional(v.number()),
    maxEdges: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const snapshot = await publishedDaoSnapshot(ctx, args.daoId, args.runId);
    if (!snapshot) return null;
    const { nodes: allNodes, edges: allEdges, uncertainties } = await snapshotDocuments(ctx, snapshot);
    const maxNodes = Math.max(10, Math.min(120, Math.floor(args.maxNodes ?? 80)));
    const maxEdges = Math.max(10, Math.min(300, Math.floor(args.maxEdges ?? 180)));
    const requestedKeys = new Set((args.nodeKeys ?? []).slice(0, 80));
    const needle = args.query?.trim().toLowerCase();
    const matchingRelations = new Set(
      needle
        ? allEdges.filter((edge: any) => `${edge.relation}\n${edge.label ?? ""}`.toLowerCase().includes(needle)).flatMap((edge: any) => [edge.fromKey, edge.toKey])
        : [],
    );
    let seeds = allNodes.filter((node: any) => {
      if (args.kind && node.kind !== args.kind) return false;
      if (requestedKeys.has(node.key) || matchingRelations.has(node.key)) return true;
      if (!needle) return requestedKeys.size === 0;
      return `${node.key}\n${node.label}\n${node.summary ?? ""}`.toLowerCase().includes(needle);
    });
    if (!needle && requestedKeys.size === 0) {
      seeds = seeds.sort((left: any, right: any) => {
        const leftRank = left.kind === "protocol" ? 3 : left.origin === "agent" ? 2 : left.kind === "contract" ? 1 : 0;
        const rightRank = right.kind === "protocol" ? 3 : right.origin === "agent" ? 2 : right.kind === "contract" ? 1 : 0;
        return rightRank - leftRank || right.confidence - left.confidence;
      });
    }
    seeds = seeds.slice(0, Math.min(32, maxNodes));
    const selectedKeys = new Set(seeds.map((node: any) => node.key));
    const selectedEdges: any[] = [];
    for (const edge of allEdges) {
      if (selectedEdges.length >= maxEdges) break;
      if (!selectedKeys.has(edge.fromKey) && !selectedKeys.has(edge.toKey)) continue;
      if (selectedKeys.size >= maxNodes && (!selectedKeys.has(edge.fromKey) || !selectedKeys.has(edge.toKey))) continue;
      selectedEdges.push(edge);
      selectedKeys.add(edge.fromKey);
      selectedKeys.add(edge.toKey);
    }
    const nodes = allNodes.filter((node: any) => selectedKeys.has(node.key)).slice(0, maxNodes);
    const finalKeys = new Set(nodes.map((node: any) => node.key));
    const edges = selectedEdges.filter((edge: any) => finalKeys.has(edge.fromKey) && finalKeys.has(edge.toKey)).slice(0, maxEdges);
    return {
      snapshot,
      nodes,
      edges,
      query: args.query ?? null,
      uncertainties: uncertainties.filter((item: any) => item.status === "open" && item.relatedNodeKeys.some((key: string) => finalKeys.has(key))).slice(0, 50),
      truncated: allNodes.length < snapshot.nodeCount || allEdges.length < snapshot.edgeCount || seeds.length >= 32 || selectedKeys.size > nodes.length,
      totals: { nodes: snapshot.nodeCount, edges: snapshot.edgeCount },
    };
  },
});

export const begin = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    schemaVersion: v.string(),
    stage: v.union(v.literal("deterministic"), v.literal("enriched")),
    sourceRevisionHash: v.string(),
    parentSnapshotId: v.optional(v.id("graphSnapshots")),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const run: any = await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    return await ctx.db.insert("graphSnapshots", {
      daoId: run.daoId,
      runId: args.runId,
      schemaVersion: args.schemaVersion,
      status: "building",
      active: false,
      stage: args.stage,
      sourceRevisionHash: args.sourceRevisionHash,
      parentSnapshotId: args.parentSnapshotId,
      nodeCount: 0,
      edgeCount: 0,
      uncertaintyCount: 0,
      createdAt: args.now,
      updatedAt: args.now,
    });
  },
});

export const appendNodes = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    snapshotId: v.id("graphSnapshots"),
    nodes: v.array(graphNode),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const run = await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot || snapshot.runId !== args.runId || snapshot.status !== "building") throw new Error("Graph snapshot is not writable");
    if (args.nodes.length > 100) throw new Error("Graph node batches are capped at 100");
    for (const node of args.nodes) {
      await ctx.db.insert("graphNodes", {
        daoId: run.daoId,
        runId: args.runId,
        snapshotId: args.snapshotId,
        ...node,
        createdAt: args.now,
      });
    }
    await ctx.db.patch(args.snapshotId, { nodeCount: snapshot.nodeCount + args.nodes.length, updatedAt: args.now });
  },
});

export const appendEdges = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    snapshotId: v.id("graphSnapshots"),
    edges: v.array(graphEdge),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const run = await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot || snapshot.runId !== args.runId || snapshot.status !== "building") throw new Error("Graph snapshot is not writable");
    if (args.edges.length > 100) throw new Error("Graph edge batches are capped at 100");
    for (const edge of args.edges) {
      await ctx.db.insert("graphEdges", {
        daoId: run.daoId,
        runId: args.runId,
        snapshotId: args.snapshotId,
        ...edge,
        createdAt: args.now,
      });
    }
    await ctx.db.patch(args.snapshotId, { edgeCount: snapshot.edgeCount + args.edges.length, updatedAt: args.now });
  },
});

export const appendUncertainties = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    snapshotId: v.id("graphSnapshots"),
    uncertainties: v.array(graphUncertainty),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const run = await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot || snapshot.runId !== args.runId || snapshot.status !== "building") throw new Error("Graph snapshot is not writable");
    if (args.uncertainties.length > 50) throw new Error("Graph uncertainty batches are capped at 50");
    for (const uncertainty of args.uncertainties) {
      await ctx.db.insert("graphUncertainties", {
        daoId: run.daoId,
        runId: args.runId,
        snapshotId: args.snapshotId,
        ...uncertainty,
        createdAt: args.now,
        updatedAt: args.now,
      });
    }
    await ctx.db.patch(args.snapshotId, {
      uncertaintyCount: (snapshot.uncertaintyCount ?? 0) + args.uncertainties.length,
      updatedAt: args.now,
    });
  },
});

export const complete = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    snapshotId: v.id("graphSnapshots"),
    summary: v.string(),
    contentHash: v.string(),
    artifactPath: v.string(),
    nodeCount: v.number(),
    edgeCount: v.number(),
    uncertaintyCount: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const run: any = await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot || snapshot.runId !== args.runId) throw new Error("Graph snapshot was not found");
    if (snapshot.nodeCount !== args.nodeCount || snapshot.edgeCount !== args.edgeCount || (snapshot.uncertaintyCount ?? 0) !== args.uncertaintyCount) {
      throw new Error("Persisted graph counts do not match the validated graph");
    }
    const priorActiveSnapshots = await ctx.db
      .query("graphSnapshots")
      .withIndex("by_run_and_active", (q) => q.eq("runId", args.runId).eq("active", true))
      .collect();
    for (const prior of priorActiveSnapshots) {
      if (prior._id !== args.snapshotId) await ctx.db.patch(prior._id, { active: false, updatedAt: args.now });
    }
    await ctx.db.patch(args.snapshotId, {
      status: "completed",
      active: true,
      summary: args.summary,
      contentHash: args.contentHash,
      artifactPath: args.artifactPath,
      updatedAt: args.now,
      publishedAt: args.now,
    });
    const dao: any = await ctx.db.get(run.daoId);
    const currentSnapshot: any = dao?.activeGraphSnapshotId ? await ctx.db.get(dao.activeGraphSnapshotId) : null;
    const currentRun: any = currentSnapshot ? await ctx.db.get(currentSnapshot.runId) : null;
    const runRevision = run.revision ?? 0;
    const currentRevision = currentRun?.revision ?? -1;
    const stageRank = snapshot.stage === "enriched" ? 2 : 1;
    const currentStageRank = currentSnapshot?.stage === "enriched" ? 2 : currentSnapshot ? 1 : 0;
    if (dao && (runRevision > currentRevision || (runRevision === currentRevision && stageRank >= currentStageRank))) {
      await ctx.db.patch(run.daoId, { activeGraphSnapshotId: args.snapshotId, updatedAt: args.now });
    }
  },
});

export const failSnapshot = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    snapshotId: v.id("graphSnapshots"),
    error: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot || snapshot.runId !== args.runId || snapshot.status !== "building") return;
    await ctx.db.patch(args.snapshotId, { status: "failed", active: false, summary: args.error.slice(0, 2_000), updatedAt: args.now });
  },
});

export const startJob = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    jobKey: v.string(),
    inputHash: v.string(),
    sourceRevisionHash: v.string(),
    scope: v.any(),
    cacheHit: v.boolean(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const run = await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const existing = await ctx.db
      .query("graphJobs")
      .withIndex("by_run_and_key", (q) => q.eq("runId", args.runId).eq("jobKey", args.jobKey))
      .unique();
    if (existing?.status === "completed" && existing.inputHash === args.inputHash) return existing;
    if (existing) {
      await ctx.db.patch(existing._id, {
        status: "running",
        inputHash: args.inputHash,
        sourceRevisionHash: args.sourceRevisionHash,
        scope: args.scope,
        attempt: existing.attempt + 1,
        cacheHit: args.cacheHit,
        error: undefined,
        updatedAt: args.now,
      });
      return await ctx.db.get(existing._id);
    }
    const id = await ctx.db.insert("graphJobs", {
      daoId: run.daoId,
      runId: args.runId,
      jobKey: args.jobKey,
      inputHash: args.inputHash,
      sourceRevisionHash: args.sourceRevisionHash,
      scope: args.scope,
      status: "running",
      attempt: 1,
      cacheHit: args.cacheHit,
      createdAt: args.now,
      updatedAt: args.now,
    });
    return await ctx.db.get(id);
  },
});

export const completeJob = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    jobKey: v.string(),
    outputContentHash: v.string(),
    outputArtifactPath: v.string(),
    cacheHit: v.boolean(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const job = await ctx.db.query("graphJobs").withIndex("by_run_and_key", (q) => q.eq("runId", args.runId).eq("jobKey", args.jobKey)).unique();
    if (!job) throw new Error("Graph enrichment job was not found");
    await ctx.db.patch(job._id, {
      status: "completed",
      outputContentHash: args.outputContentHash,
      outputArtifactPath: args.outputArtifactPath,
      cacheHit: args.cacheHit,
      error: undefined,
      completedAt: args.now,
      updatedAt: args.now,
    });
  },
});

export const failJob = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    jobKey: v.string(),
    error: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    await requireOwnedRun(ctx, args.token, args.runId, args.workerId);
    const job = await ctx.db.query("graphJobs").withIndex("by_run_and_key", (q) => q.eq("runId", args.runId).eq("jobKey", args.jobKey)).unique();
    if (!job) return;
    await ctx.db.patch(job._id, { status: "failed", error: args.error.slice(0, 2_000), completedAt: args.now, updatedAt: args.now });
  },
});
