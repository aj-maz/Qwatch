import { v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";

export const list = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("messages").order("asc").take(100);
  },
});

export const send = mutation({
  args: {
    body: v.string(),
    reply: v.string(),
  },
  handler: async (ctx, { body, reply }) => {
    const trimmedBody = body.trim();
    const trimmedReply = reply.trim();
    if (!trimmedBody) {
      throw new Error("Message cannot be empty");
    }
    if (trimmedBody.length > 2_000) {
      throw new Error("Message is too long");
    }
    if (!trimmedReply) {
      throw new Error("Reply cannot be empty");
    }

    await ctx.db.insert("messages", { role: "user", body: trimmedBody });
    await ctx.db.insert("messages", { role: "assistant", body: trimmedReply });
  },
});

export const clearAll = internalMutation({
  args: {},
  handler: async (ctx) => {
    const messages = await ctx.db.query("messages").collect();
    await Promise.all(messages.map((message) => ctx.db.delete(message._id)));
  },
});
