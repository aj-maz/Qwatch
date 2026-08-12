import { v } from "convex/values";

import { mutation, query } from "./_generated/server";

declare const process: { env: Record<string, string | undefined> };

function requireServiceToken(token: string) {
  const expected = process.env.DAO_SERVICE_TOKEN;
  if (!expected || token !== expected) throw new Error("Unauthorized RPC provider service request");
}

const providerKind = v.union(v.literal("user_private"), v.literal("discovered_public"));
const providerScope = v.union(v.literal("global"), v.literal("dao"));
const providerSource = v.union(v.literal("chat"), v.literal("agent_web"));
const providerStatus = v.union(v.literal("healthy"), v.literal("degraded"), v.literal("invalid"), v.literal("forgotten"));

export const stage = mutation({
  args: {
    token: v.string(),
    secretRef: v.string(),
    endpoint: v.string(),
    endpointFingerprint: v.string(),
    actorId: v.string(),
    conversationId: v.id("conversations"),
    daoId: v.optional(v.id("daos")),
    expiresAt: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const expired = await ctx.db
      .query("rpcSecretStaging")
      .withIndex("by_expiry", (q) => q.lt("expiresAt", args.now))
      .take(100);
    await Promise.all(expired.map((row) => ctx.db.delete(row._id)));
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation was not found");
    if (args.daoId && conversation.daoId !== args.daoId) throw new Error("RPC staging does not belong to the selected DAO");
    const existing = await ctx.db
      .query("rpcSecretStaging")
      .withIndex("by_fingerprint", (q) => q.eq("endpointFingerprint", args.endpointFingerprint))
      .collect();
    const reusable = existing.find((row) => row.conversationId === args.conversationId && row.expiresAt > args.now);
    if (reusable) return { secretRef: reusable.secretRef };
    await ctx.db.insert("rpcSecretStaging", {
      secretRef: args.secretRef,
      endpoint: args.endpoint,
      endpointFingerprint: args.endpointFingerprint,
      actorId: args.actorId,
      conversationId: args.conversationId,
      daoId: args.daoId,
      expiresAt: args.expiresAt,
      createdAt: args.now,
    });
    return { secretRef: args.secretRef };
  },
});

export const consumeStaged = mutation({
  args: {
    token: v.string(),
    secretRef: v.string(),
    daoId: v.id("daos"),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const row = await ctx.db.query("rpcSecretStaging").withIndex("by_secret_ref", (q) => q.eq("secretRef", args.secretRef)).unique();
    if (!row) throw new Error("RPC secret reference is missing or expired");
    if (row.expiresAt <= args.now) {
      await ctx.db.delete(row._id);
      throw new Error("RPC secret reference is missing or expired");
    }
    if (row.daoId && row.daoId !== args.daoId) throw new Error("RPC secret reference belongs to another DAO");
    await ctx.db.patch(row._id, { consumedAt: args.now });
    return { endpoint: row.endpoint, endpointFingerprint: row.endpointFingerprint };
  },
});

export const clearStagedFingerprint = mutation({
  args: { token: v.string(), endpointFingerprint: v.string() },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const rows = await ctx.db
      .query("rpcSecretStaging")
      .withIndex("by_fingerprint", (q) => q.eq("endpointFingerprint", args.endpointFingerprint))
      .collect();
    await Promise.all(rows.map((row) => ctx.db.delete(row._id)));
    return { deleted: rows.length };
  },
});

export const listForRegistry = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    requireServiceToken(token);
    const rows = await ctx.db.query("rpcProviders").collect();
    return rows.filter((row) => row.enabled && row.status !== "forgotten" && row.endpoint);
  },
});

export const upsert = mutation({
  args: {
    token: v.string(),
    providerId: v.string(),
    endpoint: v.string(),
    endpointFingerprint: v.string(),
    endpointHost: v.string(),
    chainId: v.number(),
    expectedChainId: v.optional(v.number()),
    kind: providerKind,
    scope: providerScope,
    daoId: v.optional(v.id("daos")),
    source: providerSource,
    documentationUrl: v.optional(v.string()),
    preferred: v.boolean(),
    status: providerStatus,
    reportedBlockNumber: v.optional(v.number()),
    supportedFeatures: v.array(v.string()),
    latencyMs: v.optional(v.number()),
    failureCount: v.number(),
    lastErrorCode: v.optional(v.string()),
    lastCheckedAt: v.optional(v.number()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    if (args.scope === "dao" && !args.daoId) throw new Error("DAO-scoped RPC provider requires a DAO");
    if (args.scope === "global" && args.daoId) throw new Error("Global RPC provider cannot have a DAO scope value");
    const sameFingerprint = await ctx.db
      .query("rpcProviders")
      .withIndex("by_fingerprint", (q) => q.eq("endpointFingerprint", args.endpointFingerprint))
      .collect();
    const existing = sameFingerprint.find((row) => row.scope === args.scope && row.daoId === args.daoId && row.status !== "forgotten");
    if (args.preferred) {
      const sameChain = await ctx.db
        .query("rpcProviders")
        .withIndex("by_chain_and_enabled", (q) => q.eq("chainId", args.chainId).eq("enabled", true))
        .collect();
      for (const row of sameChain) {
        if (row.kind === "user_private" && row.scope === args.scope && row.daoId === args.daoId && row._id !== existing?._id) {
          await ctx.db.patch(row._id, { enabled: false, preferred: false, updatedAt: args.now });
        }
      }
    }
    const value = {
      providerId: existing?.providerId ?? args.providerId,
      endpoint: args.endpoint,
      endpointFingerprint: args.endpointFingerprint,
      endpointHost: args.endpointHost,
      chainId: args.chainId,
      expectedChainId: args.expectedChainId,
      kind: args.kind,
      scope: args.scope,
      daoId: args.daoId,
      source: args.source,
      documentationUrl: args.documentationUrl,
      enabled: args.status === "healthy" || args.status === "degraded",
      preferred: args.preferred,
      status: args.status,
      reportedBlockNumber: args.reportedBlockNumber,
      supportedFeatures: args.supportedFeatures,
      latencyMs: args.latencyMs,
      failureCount: args.failureCount,
      lastErrorCode: args.lastErrorCode,
      lastCheckedAt: args.lastCheckedAt,
      updatedAt: args.now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, value);
      return { providerId: existing.providerId };
    }
    await ctx.db.insert("rpcProviders", { ...value, createdAt: args.now });
    return { providerId: args.providerId };
  },
});

export const forget = mutation({
  args: { token: v.string(), providerId: v.string(), daoId: v.id("daos"), now: v.number() },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const row = await ctx.db.query("rpcProviders").withIndex("by_provider_id", (q) => q.eq("providerId", args.providerId)).unique();
    if (!row || row.kind !== "user_private" || (row.scope === "dao" && row.daoId !== args.daoId)) {
      throw new Error("User RPC provider was not found");
    }
    await ctx.db.patch(row._id, { endpoint: undefined, enabled: false, preferred: false, status: "forgotten", updatedAt: args.now });
    return { providerId: row.providerId, forgotten: true };
  },
});
