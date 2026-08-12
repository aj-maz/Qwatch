import { v } from "convex/values";

import { mutation, query } from "./_generated/server";

declare const process: { env: Record<string, string | undefined> };

function requireServiceToken(token: string) {
  const expected = process.env.DAO_SERVICE_TOKEN;
  if (!expected || token !== expected) throw new Error("Unauthorized conversation service request");
}

export const list = query({
  args: { daoId: v.optional(v.id("daos")), runId: v.optional(v.id("daoRuns")) },
  handler: async (ctx, { daoId, runId }) => {
    if (daoId) {
      return await ctx.db.query("conversations").withIndex("by_dao", (q) => q.eq("daoId", daoId)).order("desc").take(50);
    }
    return await ctx.db
      .query("conversations")
      .withIndex("by_run", (q) => q.eq("runId", runId))
      .order("desc")
      .take(50);
  },
});

export const get = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, { conversationId }) => await ctx.db.get(conversationId),
});

export const create = mutation({
  args: {
    token: v.string(),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    graphSnapshotId: v.optional(v.id("graphSnapshots")),
    now: v.number(),
  },
  handler: async (ctx, { token, daoId, runId, graphSnapshotId, now }) => {
    requireServiceToken(token);
    const run = runId ? await ctx.db.get(runId) : null;
    if (runId && !run) throw new Error("DAO run was not found");
    const resolvedDaoId = daoId ?? run?.daoId;
    if (daoId && run && run.daoId !== daoId) throw new Error("DAO run does not belong to the selected DAO");
    if (resolvedDaoId && !(await ctx.db.get(resolvedDaoId))) throw new Error("DAO was not found");
    if (graphSnapshotId) {
      const snapshot = await ctx.db.get(graphSnapshotId);
      if (!snapshot || snapshot.daoId !== resolvedDaoId || (runId && snapshot.runId !== runId)) throw new Error("Graph snapshot does not belong to this conversation workspace");
    }
    const conversationId = await ctx.db.insert("conversations", {
      kind: resolvedDaoId ? "dao" : "general",
      daoId: resolvedDaoId,
      runId,
      graphSnapshotId,
      title: "New thread",
      turnsSinceCompaction: 0,
      contextGeneration: 0,
      createdAt: now,
      updatedAt: now,
    });
    return { conversationId };
  },
});

export const recordTurn = mutation({
  args: {
    token: v.string(),
    conversationId: v.id("conversations"),
    threadId: v.string(),
    title: v.optional(v.string()),
    contextRecovered: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, { token, conversationId, threadId, title, contextRecovered, now }) => {
    requireServiceToken(token);
    const conversation = await ctx.db.get(conversationId);
    if (!conversation) throw new Error("Conversation was not found");
    await ctx.db.patch(conversationId, {
      codexThreadId: threadId,
      title: title?.trim().slice(0, 80) || conversation.title,
      turnsSinceCompaction: (conversation.turnsSinceCompaction ?? 0) + 1,
      contextGeneration: (conversation.contextGeneration ?? 0) + (contextRecovered ? 1 : 0),
      updatedAt: now,
    });
  },
});

export const setThread = mutation({
  args: {
    token: v.string(),
    conversationId: v.id("conversations"),
    threadId: v.string(),
    title: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, { token, conversationId, threadId, title, now }) => {
    requireServiceToken(token);
    const conversation = await ctx.db.get(conversationId);
    if (!conversation) throw new Error("Conversation was not found");
    await ctx.db.patch(conversationId, {
      codexThreadId: threadId,
      title: title?.trim().slice(0, 80) || conversation.title,
      updatedAt: now,
    });
  },
});

export const storeCompaction = mutation({
  args: {
    token: v.string(),
    conversationId: v.id("conversations"),
    summary: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { token, conversationId, summary, now }) => {
    requireServiceToken(token);
    const conversation = await ctx.db.get(conversationId);
    if (!conversation) throw new Error("Conversation was not found");
    const trimmedSummary = summary.trim();
    if (!trimmedSummary) throw new Error("Conversation summary cannot be empty");
    await ctx.db.patch(conversationId, {
      codexThreadId: undefined,
      memorySummary: trimmedSummary.slice(0, 12_000),
      memoryUpdatedAt: now,
      turnsSinceCompaction: 0,
      contextGeneration: (conversation.contextGeneration ?? 0) + 1,
      updatedAt: now,
    });
  },
});
