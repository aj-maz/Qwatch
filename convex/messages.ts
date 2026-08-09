import { v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";

const sillyReplies = [
  "Fascinating. Unfortunately, I have the intelligence of a decorative spoon.",
  "I asked the database. It said: ‘sounds like a you problem.’",
  "Beep boop. Your message has been carefully ignored by zero artificial intelligences.",
  "Great question. My professional opinion is: probably snacks.",
  "I ran the numbers. They escaped.",
];

export const list = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("messages").order("asc").take(100);
  },
});

export const send = mutation({
  args: {
    body: v.string(),
  },
  handler: async (ctx, { body }) => {
    const trimmedBody = body.trim();
    if (!trimmedBody) {
      throw new Error("Message cannot be empty");
    }
    if (trimmedBody.length > 2_000) {
      throw new Error("Message is too long");
    }

    await ctx.db.insert("messages", { role: "user", body: trimmedBody });

    const reply = sillyReplies[trimmedBody.length % sillyReplies.length];
    await ctx.db.insert("messages", { role: "assistant", body: reply });
  },
});

export const clearAll = internalMutation({
  args: {},
  handler: async (ctx) => {
    const messages = await ctx.db.query("messages").collect();
    await Promise.all(messages.map((message) => ctx.db.delete(message._id)));
  },
});
