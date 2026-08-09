import { v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";

declare const process: { env: Record<string, string | undefined> };

const PHASES = [
  "intake",
  "extraction",
  "resolution",
  "matching",
  "facts",
  "interpretation",
  "assembly",
] as const;

const phaseName = v.union(
  v.literal("intake"),
  v.literal("extraction"),
  v.literal("resolution"),
  v.literal("matching"),
  v.literal("facts"),
  v.literal("interpretation"),
  v.literal("assembly"),
);

const phaseStatus = v.union(
  v.literal("pending"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("skipped"),
  v.literal("failed"),
);

const eventKind = v.union(
  v.literal("info"),
  v.literal("success"),
  v.literal("warning"),
  v.literal("error"),
  v.literal("needs_input"),
);

function requireServiceToken(token: string) {
  const expected = process.env.DAO_SERVICE_TOKEN;
  if (!expected || token !== expected) {
    throw new Error("Unauthorized DAO service request");
  }
}

function repoName(repoUrl: string) {
  const parts = new URL(repoUrl).pathname.split("/").filter(Boolean);
  return (parts.at(-1) ?? "DAO").replace(/\.git$/i, "");
}

async function appendEvent(
  ctx: any,
  run: any,
  args: {
    kind: "info" | "success" | "warning" | "error" | "needs_input";
    phase?: (typeof PHASES)[number];
    message: string;
    payload?: unknown;
    now: number;
  },
) {
  const sequence = run.nextEventSequence;
  await ctx.db.insert("runEvents", {
    runId: run._id,
    sequence,
    kind: args.kind,
    phase: args.phase,
    message: args.message,
    payload: args.payload,
    createdAt: args.now,
  });
  await ctx.db.patch(run._id, { nextEventSequence: sequence + 1, updatedAt: args.now });
}

export const create = mutation({
  args: { token: v.string(), repoUrl: v.string(), now: v.number() },
  handler: async (ctx, { token, repoUrl, now }) => {
    requireServiceToken(token);
    const existingDao = await ctx.db
      .query("daos")
      .withIndex("by_repo_url", (q) => q.eq("repoUrl", repoUrl))
      .unique();
    const daoId = existingDao
      ? existingDao._id
      : await ctx.db.insert("daos", {
          name: repoName(repoUrl),
          repoUrl,
          createdAt: now,
          updatedAt: now,
        });

    const runId = await ctx.db.insert("daoRuns", {
      daoId,
      repoUrl,
      chainIds: [],
      status: "queued",
      completedPhases: [],
      progress: 0,
      warnings: [],
      attempt: 0,
      nextEventSequence: 1,
      createdAt: now,
      updatedAt: now,
    });

    for (const name of PHASES) {
      await ctx.db.insert("runPhases", {
        runId,
        name,
        status: "pending",
        attempt: 0,
        warnings: [],
        updatedAt: now,
      });
    }

    await ctx.db.insert("runEvents", {
      runId,
      sequence: 0,
      kind: "info",
      message: "Analysis run queued",
      payload: { repoUrl },
      createdAt: now,
    });
    await ctx.db.patch(daoId, { latestRunId: runId, updatedAt: now });
    return { daoId, runId };
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const runs = await ctx.db.query("daoRuns").withIndex("by_updated_at").order("desc").take(30);
    return await Promise.all(
      runs.map(async (run) => ({
        ...run,
        dao: await ctx.db.get(run.daoId),
      })),
    );
  },
});

export const get = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (!run) return null;
    const [dao, phases, events, artifacts, manifest] = await Promise.all([
      ctx.db.get(run.daoId),
      ctx.db.query("runPhases").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("runEvents").withIndex("by_run_and_sequence", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("artifacts").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("manifests").withIndex("by_run", (q) => q.eq("runId", runId)).unique(),
    ]);
    return {
      run,
      dao,
      phases: phases.sort((a, b) => PHASES.indexOf(a.name) - PHASES.indexOf(b.name)),
      events,
      artifacts,
      manifest,
    };
  },
});

export const clearAll = internalMutation({
  args: {},
  handler: async (ctx) => {
    const tableNames = [
      "messages",
      "conversations",
      "manifests",
      "artifacts",
      "runEvents",
      "runPhases",
      "daoRuns",
      "daos",
    ] as const;
    const deleted: Record<string, number> = {};

    for (const tableName of tableNames) {
      const documents = await ctx.db.query(tableName).collect();
      await Promise.all(documents.map((document) => ctx.db.delete(document._id)));
      deleted[tableName] = documents.length;
    }

    return deleted;
  },
});

export const previousManifest = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (!run) return null;
    const manifests = await ctx.db
      .query("manifests")
      .withIndex("by_dao", (q) => q.eq("daoId", run.daoId))
      .collect();
    const previous = manifests
      .filter((manifest) => manifest.runId !== runId && manifest.createdAt < run.createdAt)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    return previous?.manifest ?? null;
  },
});

export const claimNext = mutation({
  args: {
    token: v.string(),
    workerId: v.string(),
    now: v.number(),
    leaseMs: v.number(),
  },
  handler: async (ctx, { token, workerId, now, leaseMs }) => {
    requireServiceToken(token);
    const queued = await ctx.db
      .query("daoRuns")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .order("asc")
      .first();
    const staleRunning = queued
      ? null
      : (await ctx.db
          .query("daoRuns")
          .withIndex("by_status", (q) => q.eq("status", "running"))
          .collect())
          .find((run) => (run.leaseExpiresAt ?? 0) < now);
    const run = queued ?? staleRunning;
    if (!run) return null;

    await ctx.db.patch(run._id, {
      status: "running",
      workerId,
      leaseExpiresAt: now + leaseMs,
      attempt: run.attempt + 1,
      startedAt: run.startedAt ?? now,
      updatedAt: now,
      error: undefined,
    });
    await appendEvent(ctx, run, {
      kind: "info",
      phase: run.currentPhase,
      message: staleRunning ? "Analysis run resumed after an interrupted worker" : "Analysis worker started",
      now,
    });
    return await ctx.db.get(run._id);
  },
});

export const heartbeat = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    now: v.number(),
    leaseMs: v.number(),
  },
  handler: async (ctx, { token, runId, workerId, now, leaseMs }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run || run.workerId !== workerId || run.status !== "running") return false;
    await ctx.db.patch(runId, { leaseExpiresAt: now + leaseMs, updatedAt: now });
    return true;
  },
});

export const updateRun = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    now: v.number(),
    commitSha: v.optional(v.string()),
    chainIds: v.optional(v.array(v.number())),
    observedAtBlocks: v.optional(
      v.array(v.object({ chainId: v.number(), blockNumber: v.number(), blockHash: v.optional(v.string()) })),
    ),
    agentThreadId: v.optional(v.string()),
    executionPlan: v.optional(v.any()),
    warnings: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    const patch: Record<string, unknown> = { updatedAt: args.now };
    for (const key of ["commitSha", "chainIds", "observedAtBlocks", "agentThreadId", "executionPlan", "warnings"] as const) {
      if (args[key] !== undefined) patch[key] = args[key];
    }
    await ctx.db.patch(args.runId, patch);
  },
});

export const setAgentThread = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    threadId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { token, runId, threadId, now }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run) throw new Error("DAO run was not found");
    if (!run.agentThreadId) await ctx.db.patch(runId, { agentThreadId: threadId, updatedAt: now });
    return run.agentThreadId ?? threadId;
  },
});

export const setPhase = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    phase: phaseName,
    status: phaseStatus,
    now: v.number(),
    inputHash: v.optional(v.string()),
    outputArtifactId: v.optional(v.id("artifacts")),
    warnings: v.optional(v.array(v.string())),
    error: v.optional(v.string()),
    progress: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    const phase = await ctx.db
      .query("runPhases")
      .withIndex("by_run_and_name", (q) => q.eq("runId", args.runId).eq("name", args.phase))
      .unique();
    if (!phase) throw new Error(`Missing phase row: ${args.phase}`);

    const patch: Record<string, unknown> = {
      status: args.status,
      updatedAt: args.now,
      attempt: args.status === "running" ? phase.attempt + 1 : phase.attempt,
    };
    if (args.status === "running") {
      patch.startedAt = args.now;
      patch.completedAt = undefined;
      patch.error = undefined;
    }
    if (["completed", "skipped", "failed"].includes(args.status)) patch.completedAt = args.now;
    for (const key of ["inputHash", "outputArtifactId", "warnings", "error"] as const) {
      if (args[key] !== undefined) patch[key] = args[key];
    }
    await ctx.db.patch(phase._id, patch);

    const completedPhases =
      args.status === "completed" && !run.completedPhases.includes(args.phase)
        ? [...run.completedPhases, args.phase]
        : run.completedPhases;
    await ctx.db.patch(args.runId, {
      currentPhase: args.phase,
      completedPhases,
      progress: Math.max(run.progress, args.progress),
      updatedAt: args.now,
    });
  },
});

export const addEvent = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    kind: eventKind,
    phase: v.optional(phaseName),
    message: v.string(),
    payload: v.optional(v.any()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    await appendEvent(ctx, run, args);
  },
});

export const addArtifact = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    phase: phaseName,
    kind: v.string(),
    contentHash: v.string(),
    relativePath: v.string(),
    mimeType: v.string(),
    size: v.number(),
    schemaVersion: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    return await ctx.db.insert("artifacts", {
      runId: args.runId,
      phase: args.phase,
      kind: args.kind,
      contentHash: args.contentHash,
      relativePath: args.relativePath,
      mimeType: args.mimeType,
      size: args.size,
      schemaVersion: args.schemaVersion,
      createdAt: args.now,
    });
  },
});

export const complete = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    manifestVersion: v.string(),
    manifest: v.any(),
    reportMarkdown: v.string(),
    contentHash: v.string(),
    warnings: v.array(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    const manifestId = await ctx.db.insert("manifests", {
      daoId: run.daoId,
      runId: args.runId,
      manifestVersion: args.manifestVersion,
      manifest: args.manifest,
      reportMarkdown: args.reportMarkdown,
      contentHash: args.contentHash,
      createdAt: args.now,
    });
    await ctx.db.patch(args.runId, {
      status: "completed",
      progress: 100,
      warnings: args.warnings,
      leaseExpiresAt: undefined,
      completedAt: args.now,
      updatedAt: args.now,
    });
    await ctx.db.patch(run.daoId, { latestManifestId: manifestId, latestRunId: args.runId, updatedAt: args.now });
    await appendEvent(ctx, run, {
      kind: "success",
      phase: "assembly",
      message: "DAO manifest and report are ready",
      payload: { manifestId },
      now: args.now,
    });
    return manifestId;
  },
});

export const fail = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    error: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) return;
    await ctx.db.patch(args.runId, {
      status: "failed",
      error: args.error,
      leaseExpiresAt: undefined,
      completedAt: args.now,
      updatedAt: args.now,
    });
    await appendEvent(ctx, run, { kind: "error", phase: run.currentPhase, message: args.error, now: args.now });
  },
});

export const retry = mutation({
  args: { token: v.string(), runId: v.id("daoRuns"), now: v.number() },
  handler: async (ctx, { token, runId, now }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run || !["failed", "cancelled", "waiting_for_input"].includes(run.status)) {
      throw new Error("Only interrupted runs can be retried");
    }
    await ctx.db.patch(runId, {
      status: "queued",
      error: undefined,
      inputRequest: undefined,
      workerId: undefined,
      leaseExpiresAt: undefined,
      completedAt: undefined,
      updatedAt: now,
    });
    await appendEvent(ctx, run, { kind: "info", message: "Analysis run queued for retry", now });
  },
});

export const cancel = mutation({
  args: { token: v.string(), runId: v.id("daoRuns"), now: v.number() },
  handler: async (ctx, { token, runId, now }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run || !["queued", "running", "waiting_for_input"].includes(run.status)) {
      throw new Error("Only active runs can be cancelled");
    }
    await ctx.db.patch(runId, {
      status: "cancelled",
      workerId: undefined,
      leaseExpiresAt: undefined,
      completedAt: now,
      updatedAt: now,
    });
    await appendEvent(ctx, run, { kind: "warning", phase: run.currentPhase, message: "Analysis run cancelled", now });
  },
});
