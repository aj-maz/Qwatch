import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const runStatus = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("waiting_for_input"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("cancelled"),
);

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

export default defineSchema({
  daos: defineTable({
    name: v.string(),
    repoUrl: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    latestRunId: v.optional(v.id("daoRuns")),
    latestManifestId: v.optional(v.id("manifests")),
  }).index("by_repo_url", ["repoUrl"]),

  daoRuns: defineTable({
    daoId: v.id("daos"),
    repoUrl: v.string(),
    commitSha: v.optional(v.string()),
    chainIds: v.array(v.number()),
    observedAtBlocks: v.optional(
      v.array(
        v.object({
          chainId: v.number(),
          blockNumber: v.number(),
          blockHash: v.optional(v.string()),
        }),
      ),
    ),
    status: runStatus,
    currentPhase: v.optional(phaseName),
    completedPhases: v.array(phaseName),
    progress: v.number(),
    warnings: v.array(v.string()),
    error: v.optional(v.string()),
    attempt: v.number(),
    nextEventSequence: v.number(),
    workerId: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    agentThreadId: v.optional(v.string()),
    executionPlan: v.optional(v.any()),
    inputRequest: v.optional(
      v.object({
        kind: v.string(),
        message: v.string(),
        options: v.optional(v.array(v.string())),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_dao", ["daoId"])
    .index("by_updated_at", ["updatedAt"]),

  runPhases: defineTable({
    runId: v.id("daoRuns"),
    name: phaseName,
    status: phaseStatus,
    attempt: v.number(),
    inputHash: v.optional(v.string()),
    outputArtifactId: v.optional(v.id("artifacts")),
    warnings: v.array(v.string()),
    error: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_run_and_name", ["runId", "name"]),

  runEvents: defineTable({
    runId: v.id("daoRuns"),
    sequence: v.number(),
    kind: v.union(
      v.literal("info"),
      v.literal("success"),
      v.literal("warning"),
      v.literal("error"),
      v.literal("needs_input"),
    ),
    phase: v.optional(phaseName),
    message: v.string(),
    payload: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_run_and_sequence", ["runId", "sequence"]),

  artifacts: defineTable({
    runId: v.id("daoRuns"),
    phase: phaseName,
    kind: v.string(),
    contentHash: v.string(),
    relativePath: v.string(),
    mimeType: v.string(),
    size: v.number(),
    schemaVersion: v.string(),
    createdAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_content_hash", ["contentHash"]),

  manifests: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    manifestVersion: v.string(),
    manifest: v.any(),
    reportMarkdown: v.string(),
    contentHash: v.string(),
    createdAt: v.number(),
  })
    .index("by_dao", ["daoId"])
    .index("by_run", ["runId"]),

  conversations: defineTable({
    kind: v.union(v.literal("general"), v.literal("dao"), v.literal("bootstrap")),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    codexThreadId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_dao", ["daoId"])
    .index("by_run", ["runId"]),

  messages: defineTable({
    conversationId: v.optional(v.id("conversations")),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    role: v.union(v.literal("user"), v.literal("assistant")),
    body: v.string(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_dao", ["daoId"])
    .index("by_run", ["runId"]),
});
