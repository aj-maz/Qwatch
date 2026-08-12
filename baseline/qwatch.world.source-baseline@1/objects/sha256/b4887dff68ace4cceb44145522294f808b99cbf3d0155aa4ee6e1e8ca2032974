import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";

declare const process: { env: Record<string, string | undefined> };

function requireServiceToken(token: string) {
  const expected = process.env.DAO_SERVICE_TOKEN;
  if (!expected || token !== expected) throw new Error("Unauthorized message service request");
}

async function resolveMessageScope(
  ctx: MutationCtx,
  {
    daoId,
    runId,
    graphSnapshotId,
    conversationId,
  }: {
    daoId?: Id<"daos">;
    runId?: Id<"daoRuns">;
    graphSnapshotId?: Id<"graphSnapshots">;
    conversationId?: Id<"conversations">;
  },
) {
  let resolvedDaoId = daoId;
  if (conversationId) {
    const conversation = await ctx.db.get(conversationId);
    if (!conversation) throw new Error("Conversation was not found");
    if (daoId && conversation.daoId !== daoId) throw new Error("Conversation does not belong to the selected DAO");
    if (!conversation.daoId && conversation.runId && conversation.runId !== runId) throw new Error("Conversation does not belong to the selected run");
    if (conversation.graphSnapshotId && conversation.graphSnapshotId !== graphSnapshotId) throw new Error("Conversation does not belong to the selected graph snapshot");
    resolvedDaoId = daoId ?? conversation.daoId;
  }
  return resolvedDaoId;
}

export const list = query({
  args: {
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    conversationId: v.optional(v.id("conversations")),
  },
  handler: async (ctx, { daoId, runId, conversationId }) => {
    if (conversationId) {
      const messages = await ctx.db
        .query("messages")
        .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
        .order("desc")
        .take(100);
      return messages.reverse();
    }
    if (daoId) {
      return await ctx.db
        .query("messages")
        .withIndex("by_dao", (q) => q.eq("daoId", daoId))
        .order("asc")
        .take(100);
    }
    return await ctx.db
      .query("messages")
      .withIndex("by_run", (q) => q.eq("runId", runId))
      .order("asc")
      .take(100);
  },
});

export const send = mutation({
  args: {
    body: v.string(),
    reply: v.string(),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    graphSnapshotId: v.optional(v.id("graphSnapshots")),
    conversationId: v.optional(v.id("conversations")),
  },
  handler: async (ctx, { body, reply, daoId, runId, graphSnapshotId, conversationId }) => {
    const trimmedBody = body.trim();
    const trimmedReply = reply.trim();
    if (!trimmedBody) {
      throw new Error("Message cannot be empty");
    }
    if (trimmedBody.length > 8_000) {
      throw new Error("Message is too long");
    }
    if (!trimmedReply) {
      throw new Error("Reply cannot be empty");
    }

    const resolvedDaoId = await resolveMessageScope(ctx, { daoId, runId, graphSnapshotId, conversationId });
    await ctx.db.insert("messages", { role: "user", body: trimmedBody, daoId: resolvedDaoId, runId, graphSnapshotId, conversationId });
    await ctx.db.insert("messages", { role: "assistant", body: trimmedReply, daoId: resolvedDaoId, runId, graphSnapshotId, conversationId });
  },
});

export const insertUser = mutation({
  args: {
    token: v.string(),
    body: v.string(),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    graphSnapshotId: v.optional(v.id("graphSnapshots")),
    conversationId: v.id("conversations"),
  },
  handler: async (ctx, { token, body, daoId, runId, graphSnapshotId, conversationId }) => {
    requireServiceToken(token);
    const trimmedBody = body.trim();
    if (!trimmedBody) throw new Error("Message cannot be empty");
    if (trimmedBody.length > 8_000) throw new Error("Message is too long");
    const resolvedDaoId = await resolveMessageScope(ctx, { daoId, runId, graphSnapshotId, conversationId });
    return await ctx.db.insert("messages", {
      role: "user",
      body: trimmedBody,
      daoId: resolvedDaoId,
      runId,
      graphSnapshotId,
      conversationId,
    });
  },
});

export const insertAssistant = mutation({
  args: {
    token: v.string(),
    body: v.string(),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    graphSnapshotId: v.optional(v.id("graphSnapshots")),
    conversationId: v.id("conversations"),
  },
  handler: async (ctx, { token, body, daoId, runId, graphSnapshotId, conversationId }) => {
    requireServiceToken(token);
    const trimmedBody = body.trim();
    if (!trimmedBody) throw new Error("Reply cannot be empty");
    const resolvedDaoId = await resolveMessageScope(ctx, { daoId, runId, graphSnapshotId, conversationId });
    return await ctx.db.insert("messages", {
      role: "assistant",
      body: trimmedBody,
      daoId: resolvedDaoId,
      runId,
      graphSnapshotId,
      conversationId,
    });
  },
});

export const clearAll = internalMutation({
  args: {},
  handler: async (ctx) => {
    const messages = await ctx.db.query("messages").collect();
    await Promise.all(messages.map((message) => ctx.db.delete(message._id)));
  },
});
