const PHASES = ["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"];

function doc(_id, _creationTime, value) {
  return { _id, _creationTime, ...value };
}

function run(id, creationTime, status, extra = {}) {
  return doc(id, creationTime, {
    daoId: "dao_alpha",
    repoUrl: "https://github.com/example/contracts",
    revision: 1,
    chainIds: [1],
    status,
    completedPhases: status === "completed" ? PHASES : [],
    progress: status === "completed" ? 100 : 25,
    warnings: [],
    attempt: 1,
    nextEventSequence: 1,
    createdAt: creationTime,
    updatedAt: creationTime,
    ...extra,
  });
}

export function legacyExportFixture({ artifactHash, artifactSize }) {
  const tables = Object.fromEntries([
    "daos", "evidenceSources", "daoRuns", "runEvidenceSources", "runPhases", "runEvents", "artifacts", "manifests",
    "graphSnapshots", "graphNodes", "graphEdges", "graphUncertainties", "graphJobs", "dashboards", "adminInputRequests",
    "adminFeedbackEvents", "learningProposals", "daoLearnings", "conversations", "rpcProviders", "rpcSecretStaging", "messages",
  ].map((table) => [table, []]));

  tables.daos.push(doc("dao_alpha", 1, {
    name: "Alpha DAO",
    repoUrl: "https://github.com/example/contracts",
    createdAt: 1,
    updatedAt: 100,
    latestRunId: "run_successor",
    latestManifestId: "manifest_completed",
    activeGraphSnapshotId: "graph_completed",
  }));
  tables.evidenceSources.push(
    doc("source_primary", 2, { daoId: "dao_alpha", kind: "repository", role: "contract_source", repoUrl: "https://github.com/example/contracts", normalizedUrl: "https://github.com/example/contracts", enabled: true, createdBy: "user", createdAt: 2, updatedAt: 2 }),
    doc("source_docs", 3, { daoId: "dao_alpha", kind: "repository", role: "documentation", repoUrl: "https://github.com/example/docs", normalizedUrl: "https://github.com/example/docs", enabled: true, createdBy: "user", createdAt: 3, updatedAt: 3 }),
  );
  tables.daoRuns.push(
    run("run_completed", 10, "completed", { currentPhase: "assembly", completedAt: 20 }),
    run("run_partial", 21, "completed", { currentPhase: "assembly", warnings: ["RPC unavailable"], completedAt: 30 }),
    run("run_failed", 31, "failed", { error: "fixture failure" }),
    run("run_cancelled", 41, "cancelled"),
    run("run_successor", 51, "completed", { parentRunId: "run_completed", revision: 2, revisionReason: "repository_added", completedAt: 60 }),
    run("run_reverify", 61, "completed", { parentRunId: "run_partial", revision: 2, revisionReason: "exact_reverification", reuseParentEvidence: true, completedAt: 70 }),
    run("run_multi", 71, "completed", { completedAt: 80 }),
  );
  tables.runEvidenceSources.push(
    doc("run_source_primary", 11, { daoId: "dao_alpha", runId: "run_completed", evidenceSourceId: "source_primary", role: "contract_source", repoUrl: "https://github.com/example/contracts", commitSha: "a".repeat(40), workspaceKey: "primary", isPrimary: true, createdAt: 11, updatedAt: 11 }),
    doc("run_multi_primary", 72, { daoId: "dao_alpha", runId: "run_multi", evidenceSourceId: "source_primary", role: "contract_source", repoUrl: "https://github.com/example/contracts", commitSha: "a".repeat(40), workspaceKey: "primary", isPrimary: true, createdAt: 72, updatedAt: 72 }),
    doc("run_multi_docs", 73, { daoId: "dao_alpha", runId: "run_multi", evidenceSourceId: "source_docs", role: "documentation", repoUrl: "https://github.com/example/docs", commitSha: "b".repeat(40), workspaceKey: "docs", isPrimary: false, createdAt: 73, updatedAt: 73 }),
  );
  tables.artifacts.push(doc("artifact_manifest", 15, {
    runId: "run_completed",
    phase: "assembly",
    kind: "manifest",
    contentHash: artifactHash,
    relativePath: "runs/run_completed/artifacts/assembly/manifest.json",
    mimeType: "application/json",
    size: artifactSize,
    schemaVersion: "1.3.0",
    createdAt: 15,
  }));
  tables.runPhases.push(doc("phase_assembly", 14, { runId: "run_completed", name: "assembly", status: "completed", attempt: 1, outputArtifactId: "artifact_manifest", warnings: [], completedAt: 16, updatedAt: 16 }));
  tables.runEvents.push(doc("event_completed", 16, { runId: "run_completed", sequence: 0, kind: "success", phase: "assembly", message: "Completed", createdAt: 16 }));
  tables.manifests.push(doc("manifest_completed", 17, { daoId: "dao_alpha", runId: "run_completed", manifestVersion: "1.3.0", manifest: { schemaVersion: "1.3.0" }, reportMarkdown: "# Fixture", contentHash: artifactHash, createdAt: 17 }));
  tables.graphSnapshots.push(doc("graph_completed", 18, { daoId: "dao_alpha", runId: "run_completed", schemaVersion: "qwatch-knowledge-graph-v1", status: "completed", active: true, stage: "enriched", nodeCount: 1, edgeCount: 1, uncertaintyCount: 1, contentHash: "graph-hash", createdAt: 18, updatedAt: 18, publishedAt: 18 }));
  tables.graphNodes.push(doc("graph_node", 19, { daoId: "dao_alpha", runId: "run_completed", snapshotId: "graph_completed", key: "protocol:alpha", kind: "protocol", label: "Alpha", confidence: 1, origin: "deterministic", evidence: [], createdAt: 19 }));
  tables.graphEdges.push(doc("graph_edge", 20, { daoId: "dao_alpha", runId: "run_completed", snapshotId: "graph_completed", key: "edge:self", fromKey: "protocol:alpha", toKey: "protocol:alpha", relation: "describes", confidence: 1, origin: "deterministic", evidence: [], createdAt: 20 }));
  tables.graphUncertainties.push(doc("graph_uncertainty", 21, { daoId: "dao_alpha", runId: "run_completed", snapshotId: "graph_completed", key: "uncertainty:fixture", kind: "coverage", summary: "Fixture uncertainty", confidence: 0.5, evidence: [], relatedNodeKeys: ["protocol:alpha"], status: "open", createdAt: 21, updatedAt: 21 }));
  tables.graphJobs.push(doc("graph_job", 22, { daoId: "dao_alpha", runId: "run_completed", jobKey: "fixture", inputHash: "c".repeat(64), sourceRevisionHash: "d".repeat(64), scope: {}, status: "completed", attempt: 1, createdAt: 22, updatedAt: 22, completedAt: 22 }));
  tables.conversations.push(doc("conversation_alpha", 23, { kind: "bootstrap", daoId: "dao_alpha", runId: "run_completed", graphSnapshotId: "graph_completed", title: "Fixture", createdAt: 23, updatedAt: 23 }));
  tables.dashboards.push(doc("dashboard_alpha", 24, { daoId: "dao_alpha", runId: "run_completed", conversationId: "conversation_alpha", schemaVersion: "qwatch-dashboard-v1", catalogVersion: "qwatch-dashboard-catalog-v1", title: "Fixture", intent: {}, spec: {}, createdBy: "agent", createdAt: 24, updatedAt: 24 }));
  tables.adminInputRequests.push(doc("input_alpha", 25, { daoId: "dao_alpha", runId: "run_completed", dashboardId: "dashboard_alpha", targetKind: "protocol", targetId: "protocol:alpha", capabilityId: "entity.identify_wallet@1", title: "Fixture", question: "Who?", whyNeeded: "Evidence", priority: "optional", answerSchema: {}, evidenceRefs: [], status: "answered", answeredByFeedbackId: "feedback_alpha", createdAt: 25, updatedAt: 26 }));
  tables.adminFeedbackEvents.push(doc("feedback_alpha", 26, { daoId: "dao_alpha", runId: "run_completed", dashboardId: "dashboard_alpha", requestId: "input_alpha", actorId: "admin", source: "inline", targetKind: "protocol", targetId: "protocol:alpha", capabilityId: "entity.identify_wallet@1", value: { label: "Alpha" }, evidenceRefs: [], createdAt: 26 }));
  tables.learningProposals.push(doc("proposal_alpha", 27, { daoId: "dao_alpha", runId: "run_completed", dashboardId: "dashboard_alpha", kind: "identity_mapping", proposedChange: {}, sourceFeedbackIds: ["feedback_alpha"], reason: "Fixture", confidence: 1, risk: "low", status: "approved", reviewedBy: "admin", reviewedAt: 28, createdAt: 27, updatedAt: 28 }));
  tables.daoLearnings.push(doc("learning_alpha", 28, { daoId: "dao_alpha", kind: "identity_mapping", value: {}, sourceProposalId: "proposal_alpha", status: "active", approvedBy: "admin", createdAt: 28, updatedAt: 28 }));
  tables.rpcProviders.push(doc("rpc_provider_alpha", 29, { providerId: "provider-alpha", endpointFingerprint: "fingerprint", endpointHost: "rpc.example", chainId: 1, expectedChainId: 1, kind: "user_private", scope: "dao", daoId: "dao_alpha", source: "chat", enabled: true, preferred: true, status: "healthy", supportedFeatures: [], failureCount: 0, createdAt: 29, updatedAt: 29 }));
  tables.rpcSecretStaging.push(doc("rpc_stage_alpha", 30, { secretRef: "secret-alpha", endpoint: "https://secret.invalid/key", endpointFingerprint: "fingerprint", actorId: "admin", conversationId: "conversation_alpha", daoId: "dao_alpha", expiresAt: 40, createdAt: 30 }));
  tables.messages.push(doc("message_alpha", 31, { conversationId: "conversation_alpha", daoId: "dao_alpha", runId: "run_completed", graphSnapshotId: "graph_completed", role: "assistant", body: "Fixture answer" }));

  const goldenSelection = {
    schemaVersion: "qwatch-golden-selection-v1",
    selections: [
      { scenario: "completed", table: "daoRuns", id: "run_completed" },
      { scenario: "partial", table: "daoRuns", id: "run_partial" },
      { scenario: "failed", table: "daoRuns", id: "run_failed" },
      { scenario: "cancelled", table: "daoRuns", id: "run_cancelled" },
      { scenario: "successor", table: "daoRuns", id: "run_successor" },
      { scenario: "reverify", table: "daoRuns", id: "run_reverify" },
      { scenario: "multi_repository", table: "daoRuns", id: "run_multi" },
      { scenario: "graph", table: "graphSnapshots", id: "graph_completed" },
      { scenario: "dashboard", table: "dashboards", id: "dashboard_alpha" },
      { scenario: "feedback", table: "adminFeedbackEvents", id: "feedback_alpha" },
      { scenario: "conversation", table: "conversations", id: "conversation_alpha" },
    ],
  };
  return { tables, goldenSelection };
}
