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
  v.literal("graph"),
  v.literal("assembly"),
);

const phaseStatus = v.union(
  v.literal("pending"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("skipped"),
  v.literal("failed"),
);

const repositoryRole = v.union(
  v.literal("contract_source"),
  v.literal("deployment_registry"),
  v.literal("subgraph"),
  v.literal("sdk"),
  v.literal("documentation"),
  v.literal("governance"),
  v.literal("application"),
  v.literal("unknown"),
);

export default defineSchema({
  daos: defineTable({
    name: v.string(),
    // Kept optional while legacy repository-first DAOs are migrated. New DAOs
    // are independent protocol workspaces and own repositories through
    // evidenceSources.
    repoUrl: v.optional(v.string()),
    organizationUrl: v.optional(v.string()),
    organizationLogin: v.optional(v.string()),
    discoverySummary: v.optional(v.any()),
    createdAt: v.number(),
    updatedAt: v.number(),
    latestRunId: v.optional(v.id("daoRuns")),
    latestManifestId: v.optional(v.id("manifests")),
    activeGraphSnapshotId: v.optional(v.id("graphSnapshots")),
  })
    .index("by_repo_url", ["repoUrl"])
    .index("by_organization_login", ["organizationLogin"]),

  evidenceSources: defineTable({
    daoId: v.id("daos"),
    kind: v.literal("repository"),
    role: repositoryRole,
    repoUrl: v.string(),
    normalizedUrl: v.string(),
    label: v.optional(v.string()),
    enabled: v.boolean(),
    discoveredFrom: v.optional(v.string()),
    createdBy: v.union(v.literal("user"), v.literal("agent"), v.literal("system")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_dao", ["daoId"])
    .index("by_dao_and_url", ["daoId", "normalizedUrl"]),

  daoRuns: defineTable({
    daoId: v.id("daos"),
    repoUrl: v.string(),
    parentRunId: v.optional(v.id("daoRuns")),
    revision: v.optional(v.number()),
    revisionReason: v.optional(v.string()),
    reuseParentEvidence: v.optional(v.boolean()),
    commitSha: v.optional(v.string()),
    chainIds: v.array(v.number()),
    observedAtBlocks: v.optional(
      v.array(
        v.object({
          chainId: v.number(),
          blockNumber: v.number(),
          blockHash: v.optional(v.string()),
          rpcProviderId: v.optional(v.string()),
          rpcProviderKind: v.optional(v.string()),
          rpcEndpointHost: v.optional(v.string()),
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
    // Legacy runs may retain this historical field. Pipeline code has no write
    // path for it; durable graph state lives in graphJobs and graphSnapshots.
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

  runEvidenceSources: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    evidenceSourceId: v.id("evidenceSources"),
    role: repositoryRole,
    repoUrl: v.string(),
    commitSha: v.optional(v.string()),
    workspaceKey: v.string(),
    isPrimary: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_evidence_source", ["evidenceSourceId"]),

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

  graphSnapshots: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    schemaVersion: v.string(),
    status: v.union(v.literal("building"), v.literal("completed"), v.literal("failed")),
    active: v.optional(v.boolean()),
    stage: v.optional(v.union(v.literal("deterministic"), v.literal("enriched"))),
    sourceRevisionHash: v.optional(v.string()),
    parentSnapshotId: v.optional(v.id("graphSnapshots")),
    summary: v.optional(v.string()),
    nodeCount: v.number(),
    edgeCount: v.number(),
    uncertaintyCount: v.optional(v.number()),
    contentHash: v.optional(v.string()),
    artifactPath: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    publishedAt: v.optional(v.number()),
  })
    .index("by_run", ["runId"])
    .index("by_run_and_active", ["runId", "active"])
    .index("by_dao", ["daoId"]),

  graphNodes: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    snapshotId: v.id("graphSnapshots"),
    key: v.string(),
    kind: v.string(),
    label: v.string(),
    summary: v.optional(v.string()),
    confidence: v.number(),
    origin: v.union(v.literal("deterministic"), v.literal("agent")),
    evidence: v.array(v.any()),
    properties: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_snapshot", ["snapshotId"])
    .index("by_run_and_key", ["runId", "key"])
    .index("by_run_and_kind", ["runId", "kind"]),

  graphEdges: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    snapshotId: v.id("graphSnapshots"),
    key: v.string(),
    fromKey: v.string(),
    toKey: v.string(),
    relation: v.string(),
    label: v.optional(v.string()),
    confidence: v.number(),
    origin: v.union(v.literal("deterministic"), v.literal("agent")),
    evidence: v.array(v.any()),
    properties: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_snapshot", ["snapshotId"])
    .index("by_run_and_from", ["runId", "fromKey"])
    .index("by_run_and_to", ["runId", "toKey"])
    .index("by_run_and_relation", ["runId", "relation"]),

  graphUncertainties: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    snapshotId: v.id("graphSnapshots"),
    key: v.string(),
    kind: v.string(),
    summary: v.string(),
    confidence: v.number(),
    evidence: v.array(v.any()),
    relatedNodeKeys: v.array(v.string()),
    recommendedAction: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("resolved"), v.literal("dismissed")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_snapshot", ["snapshotId"])
    .index("by_run_and_status", ["runId", "status"]),

  graphJobs: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    jobKey: v.string(),
    inputHash: v.string(),
    sourceRevisionHash: v.string(),
    scope: v.any(),
    status: v.union(v.literal("pending"), v.literal("running"), v.literal("completed"), v.literal("failed")),
    attempt: v.number(),
    cacheHit: v.optional(v.boolean()),
    outputContentHash: v.optional(v.string()),
    outputArtifactPath: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_run", ["runId"])
    .index("by_run_and_key", ["runId", "jobKey"])
    .index("by_input_hash", ["inputHash"]),

  dashboards: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    conversationId: v.optional(v.id("conversations")),
    schemaVersion: v.string(),
    catalogVersion: v.string(),
    title: v.string(),
    intent: v.any(),
    spec: v.any(),
    manifestHash: v.optional(v.string()),
    createdBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_dao", ["daoId"]),

  adminInputRequests: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    dashboardId: v.optional(v.id("dashboards")),
    targetKind: v.string(),
    targetId: v.string(),
    capabilityId: v.string(),
    title: v.string(),
    question: v.string(),
    whyNeeded: v.string(),
    priority: v.union(v.literal("blocking"), v.literal("important"), v.literal("optional")),
    answerSchema: v.any(),
    evidenceRefs: v.array(v.string()),
    manifestHash: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("answered"), v.literal("expired"), v.literal("dismissed")),
    expiresAt: v.optional(v.number()),
    answeredByFeedbackId: v.optional(v.id("adminFeedbackEvents")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_dashboard", ["dashboardId"])
    .index("by_run_and_status", ["runId", "status"]),

  adminFeedbackEvents: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    dashboardId: v.optional(v.id("dashboards")),
    requestId: v.optional(v.id("adminInputRequests")),
    actorId: v.string(),
    source: v.union(v.literal("inline"), v.literal("conversation")),
    targetKind: v.string(),
    targetId: v.string(),
    capabilityId: v.string(),
    value: v.any(),
    reason: v.optional(v.string()),
    evidenceRefs: v.array(v.string()),
    manifestHash: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_dashboard", ["dashboardId"])
    .index("by_target", ["runId", "targetKind", "targetId"]),

  learningProposals: defineTable({
    daoId: v.id("daos"),
    runId: v.id("daoRuns"),
    dashboardId: v.optional(v.id("dashboards")),
    kind: v.union(
      v.literal("dao_memory"),
      v.literal("priority_policy"),
      v.literal("dashboard_preference"),
      v.literal("identity_mapping"),
      v.literal("playbook"),
    ),
    proposedChange: v.any(),
    sourceFeedbackIds: v.array(v.id("adminFeedbackEvents")),
    reason: v.string(),
    confidence: v.number(),
    risk: v.union(v.literal("low"), v.literal("medium"), v.literal("high")),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"), v.literal("superseded")),
    reviewedBy: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_dao", ["daoId"])
    .index("by_dao_and_status", ["daoId", "status"]),

  daoLearnings: defineTable({
    daoId: v.id("daos"),
    kind: v.union(
      v.literal("dao_memory"),
      v.literal("priority_policy"),
      v.literal("dashboard_preference"),
      v.literal("identity_mapping"),
      v.literal("playbook"),
    ),
    value: v.any(),
    sourceProposalId: v.id("learningProposals"),
    status: v.union(v.literal("active"), v.literal("superseded")),
    approvedBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_dao", ["daoId"])
    .index("by_dao_and_status", ["daoId", "status"]),

  conversations: defineTable({
    kind: v.union(v.literal("general"), v.literal("dao"), v.literal("bootstrap")),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    graphSnapshotId: v.optional(v.id("graphSnapshots")),
    title: v.optional(v.string()),
    codexThreadId: v.optional(v.string()),
    memorySummary: v.optional(v.string()),
    memoryUpdatedAt: v.optional(v.number()),
    turnsSinceCompaction: v.optional(v.number()),
    contextGeneration: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_dao", ["daoId"])
    .index("by_run", ["runId"]),

  rpcProviders: defineTable({
    providerId: v.string(),
    endpoint: v.optional(v.string()),
    endpointFingerprint: v.string(),
    endpointHost: v.string(),
    chainId: v.optional(v.number()),
    expectedChainId: v.optional(v.number()),
    kind: v.union(v.literal("user_private"), v.literal("discovered_public")),
    scope: v.union(v.literal("global"), v.literal("dao")),
    daoId: v.optional(v.id("daos")),
    source: v.union(v.literal("chat"), v.literal("agent_web")),
    documentationUrl: v.optional(v.string()),
    enabled: v.boolean(),
    preferred: v.boolean(),
    status: v.union(v.literal("healthy"), v.literal("degraded"), v.literal("invalid"), v.literal("forgotten")),
    reportedBlockNumber: v.optional(v.number()),
    supportedFeatures: v.array(v.string()),
    latencyMs: v.optional(v.number()),
    failureCount: v.number(),
    lastErrorCode: v.optional(v.string()),
    lastCheckedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_provider_id", ["providerId"])
    .index("by_chain_and_enabled", ["chainId", "enabled"])
    .index("by_dao_and_chain", ["daoId", "chainId"])
    .index("by_fingerprint", ["endpointFingerprint"]),

  rpcSecretStaging: defineTable({
    secretRef: v.string(),
    endpoint: v.string(),
    endpointFingerprint: v.string(),
    actorId: v.string(),
    conversationId: v.id("conversations"),
    daoId: v.optional(v.id("daos")),
    expiresAt: v.number(),
    consumedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_secret_ref", ["secretRef"])
    .index("by_fingerprint", ["endpointFingerprint"])
    .index("by_expiry", ["expiresAt"]),

  messages: defineTable({
    conversationId: v.optional(v.id("conversations")),
    daoId: v.optional(v.id("daos")),
    runId: v.optional(v.id("daoRuns")),
    graphSnapshotId: v.optional(v.id("graphSnapshots")),
    role: v.union(v.literal("user"), v.literal("assistant")),
    body: v.string(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_dao", ["daoId"])
    .index("by_run", ["runId"]),
});
