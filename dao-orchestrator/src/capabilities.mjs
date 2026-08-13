import { randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { postJson } from "./lib.mjs";
import { buildContractSurface } from "./contract-surface.mjs";
import { readGovernanceProposal } from "./governance-proposals.mjs";
import { INVESTIGATOR_TOOL_DEFINITIONS as CAPABILITY_DEFINITIONS } from "../../shared/investigator-tools.mjs";

const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{6,128}$/;
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;

export { CAPABILITY_DEFINITIONS };

function validateRunId(value) {
  if (typeof value !== "string" || !RUN_ID_PATTERN.test(value)) throw new Error("Invalid DAO run identifier");
  return value;
}

function requireString(value, name, maxLength) {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw new Error(`${name} must be a non-empty string no longer than ${maxLength} characters`);
  }
  return value;
}

function boundedInteger(value, fallback, minimum, maximum) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new Error(`Expected an integer from ${minimum} to ${maximum}`);
  }
  return number;
}

function runnerHeaders(context) {
  return { Authorization: `Bearer ${context.coreGatewayToken}` };
}

function artifactSummary(artifact) {
  return {
    id: artifact._id,
    phase: artifact.phase,
    kind: artifact.kind,
    contentHash: artifact.contentHash,
    relativePath: artifact.relativePath,
    mimeType: artifact.mimeType,
    size: artifact.size,
    schemaVersion: artifact.schemaVersion,
  };
}

function summarizeCompile(value) {
  return {
    schemaVersion: value.result?.schemaVersion,
    compiled: value.result?.compiled ?? false,
    toolchains: value.result?.toolchains ?? [],
    compiler: value.result?.compiler ?? {},
    artifactCount: value.result?.artifacts?.length ?? 0,
    artifacts: (value.result?.artifacts ?? []).slice(0, 200).map((artifact) => ({
      id: artifact.id,
      contractName: artifact.contractName,
      sourceName: artifact.sourceName,
      artifactPath: artifact.artifactPath,
      evidenceSourceId: artifact.evidenceSourceId,
      workspaceKey: artifact.workspaceKey,
      repoUrl: artifact.repoUrl,
      commitSha: artifact.commitSha,
    })),
    truncated: (value.result?.artifacts?.length ?? 0) > 200,
    warnings: value.result?.warnings ?? [],
    cache: value.result?.cache,
    artifact: value.artifact,
  };
}

function summarizeSlither(value) {
  return {
    schemaVersion: value.result?.schemaVersion,
    completed: value.result?.completed ?? false,
    findingCount: value.result?.findings?.length ?? 0,
    findings: (value.result?.findings ?? []).slice(0, 200),
    truncated: (value.result?.findings?.length ?? 0) > 200,
    warnings: value.result?.warnings ?? [],
    artifact: value.artifact,
  };
}

async function safeArtifactPath(analysisRoot, relativePath) {
  const root = await realpath(analysisRoot);
  const candidate = await realpath(path.resolve(root, relativePath));
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
    throw new Error("Artifact path escaped the analysis workspace");
  }
  return candidate;
}

export function createCapabilityService({ context, convex, analysisRoot = "/analysis", postJsonImpl = postJson, fetchImpl = fetch }) {
  async function runDetails(runId) {
    const details = await convex.query(context.daoApi.get, { runId: validateRunId(runId) });
    if (!details) throw new Error("DAO analysis run was not found");
    return details;
  }

  async function runnerCall(details, endpoint, body = {}, timeoutMs = 15 * 60_000) {
    return await postJsonImpl(
      `${context.repoRunnerUrl}${endpoint}`,
      {
        runId: details.run._id,
        repoUrl: details.run.repoUrl,
        commitSha: details.run.commitSha,
        repositories: (details.sources ?? []).map((source) => ({
          evidenceSourceId: source.evidenceSourceId,
          repoUrl: source.repoUrl,
          commitSha: source.commitSha,
          role: source.role,
          workspaceKey: source.workspaceKey,
          isPrimary: source.isPrimary,
        })),
        ...body,
      },
      runnerHeaders(context),
      timeoutMs,
    );
  }

  async function execute(name, args = {}) {
    const details = await runDetails(args.runId);
    switch (name) {
      case "workspace_intake":
        return await runnerCall(details, "/tasks/intake", {}, 4 * 60_000);
      case "deployment_extract":
        return await runnerCall(details, "/tasks/extraction", {}, 3 * 60_000);
      case "build_compile":
        return await runnerCall(details, "/tasks/compile", {
          evmVersion: args.evmVersion,
          optimizerRuns: Number.isInteger(args.optimizerRuns) ? args.optimizerRuns : undefined,
        });
      case "repository_facts":
        return await runnerCall(details, "/tasks/facts", {
          artifactIds: Array.isArray(args.artifactIds) ? args.artifactIds.filter((id) => typeof id === "string").slice(0, 2_000) : [],
        });
      case "analysis_slither":
        return await runnerCall(details, "/capabilities/analysis/slither");
      case "rpc_provider_status": {
        const requested = Array.isArray(args.chainIds)
          ? args.chainIds.map(Number).filter(Number.isInteger).slice(0, 20)
          : details.run.chainIds;
        const options = { daoId: details.run.daoId };
        const chainIds = [...new Set(requested.length ? requested : context.rpcProviders.describe(undefined, options).map((provider) => provider.chainId))];
        const providers = context.rpcProviders.describe(chainIds, options);
        const probes = args.probe === false ? [] : await Promise.all(chainIds.map((chainId) => context.rpcProviders.probe(chainId, options)));
        return {
          providers,
          probes,
          selection: chainIds.map((chainId) => {
            const provider = context.rpcProviders.get(chainId, options);
            return { chainId, providerId: provider?.id ?? null, reason: provider ? `${provider.kind}_provider` : "no_provider" };
          }),
        };
      }
      case "rpc_provider_register": {
        const hasSecretRef = typeof args.secretRef === "string" && args.secretRef.length > 0;
        const hasEndpoint = typeof args.endpoint === "string" && args.endpoint.length > 0;
        if (hasSecretRef === hasEndpoint) throw new Error("Provide exactly one of secretRef or endpoint");
        let endpoint = hasEndpoint ? requireString(args.endpoint, "endpoint", 4_096) : null;
        if (hasSecretRef) {
          if (!/^rpc-secret:[0-9a-f-]{36}$/i.test(args.secretRef)) throw new Error("Invalid RPC secret reference");
          const staged = await convex.mutation(context.rpcApi.consumeStaged, {
            token: context.daoServiceToken,
            secretRef: args.secretRef,
            daoId: details.run.daoId,
            now: Date.now(),
          });
          endpoint = staged.endpoint;
        }
        const scope = args.scope === "dao" ? "dao" : "global";
        const provider = await context.rpcProviders.registerUser({
          endpoint,
          expectedChainId: Number.isInteger(args.expectedChainId) ? args.expectedChainId : undefined,
          scope,
          daoId: scope === "dao" ? details.run.daoId : undefined,
          preferred: args.prefer !== false,
        });
        await convex.mutation(context.rpcApi.upsert, {
          token: context.daoServiceToken,
          ...context.rpcProviders.persistable(provider),
          now: Date.now(),
        });
        await convex.mutation(context.rpcApi.clearStagedFingerprint, {
          token: context.daoServiceToken,
          endpointFingerprint: context.rpcProviders.persistable(provider).endpointFingerprint,
        });
        return { provider: context.rpcProviders.describe([provider.chainId], { daoId: details.run.daoId }).find((item) => item.providerId === provider.id) };
      }
      case "rpc_provider_register_public": {
        const documentationUrl = requireString(args.documentationUrl, "documentationUrl", 2_000);
        const documentation = new URL(documentationUrl);
        if (!["http:", "https:"].includes(documentation.protocol)) throw new Error("documentationUrl must be HTTP(S)");
        const provider = await context.rpcProviders.registerPublic({
          endpoint: requireString(args.endpoint, "endpoint", 4_096),
          expectedChainId: boundedInteger(args.expectedChainId, undefined, 1, Number.MAX_SAFE_INTEGER),
          documentationUrl,
        });
        await convex.mutation(context.rpcApi.upsert, {
          token: context.daoServiceToken,
          ...context.rpcProviders.persistable(provider),
          now: Date.now(),
        });
        return { provider: context.rpcProviders.describe([provider.chainId], { daoId: details.run.daoId }).find((item) => item.providerId === provider.id) };
      }
      case "rpc_provider_forget": {
        const providerId = requireString(args.providerId, "providerId", 120);
        await convex.mutation(context.rpcApi.forget, {
          token: context.daoServiceToken,
          providerId,
          daoId: details.run.daoId,
          now: Date.now(),
        });
        context.rpcProviders.forget(providerId);
        return { providerId, forgotten: true };
      }
      case "governance_proposal_read":
        return await readGovernanceProposal({
          proposalUrl: requireString(args.proposalUrl, "proposalUrl", 2_000),
          fetchImpl,
          rpcProviders: context.rpcProviders,
          providerOptions: { daoId: details.run.daoId },
        });
      case "repository_search":
        return await runnerCall(details, "/capabilities/repository/search", {
          query: requireString(args.query, "query", 500),
          path: args.path === undefined ? undefined : requireString(args.path, "path", 1_000),
          workspaceKey: args.workspaceKey === undefined ? undefined : requireString(args.workspaceKey, "workspaceKey", 120),
          glob: args.glob === undefined ? undefined : requireString(args.glob, "glob", 500),
          maxResults: boundedInteger(args.maxResults, 100, 1, 200),
        }, 2 * 60_000);
      case "repository_read":
        return await runnerCall(details, "/capabilities/repository/read", {
          path: requireString(args.path, "path", 1_000),
          workspaceKey: args.workspaceKey === undefined ? undefined : requireString(args.workspaceKey, "workspaceKey", 120),
          startLine: boundedInteger(args.startLine, 1, 1, 10_000_000),
          maxLines: boundedInteger(args.maxLines, 200, 1, 500),
        }, 2 * 60_000);
      case "evidence_repository_add":
        return await convex.mutation(context.daoApi.addRepositoryAndCreateSuccessor, {
          token: context.daoServiceToken,
          runId: validateRunId(args.runId),
          repoUrl: requireString(args.repoUrl, "repoUrl", 1_000),
          role: requireString(args.role, "role", 80),
          discoveredFrom: args.discoveredFrom === undefined ? undefined : requireString(args.discoveredFrom, "discoveredFrom", 2_000),
          createdBy: "agent",
          now: Date.now(),
        });
      case "investigation_reverify":
        return await convex.mutation(context.daoApi.createSuccessor, {
          token: context.daoServiceToken,
          runId: validateRunId(args.runId),
          reason: requireString(args.reason, "reason", 500),
          createdBy: "agent",
          now: Date.now(),
        });
      case "run_get_context":
        return details;
      case "contract_surface_discover": {
        const factsPath = await safeArtifactPath(analysisRoot, path.join("runs", details.run._id, "artifacts", "facts", "fact-tables.json"));
        const factTables = JSON.parse(await readFile(factsPath, "utf8"));
        const surface = buildContractSurface({ contracts: factTables.contracts ?? [] });
        const allowedDispositions = new Set(["confirmed", "probable", "contextual", "unresolved", "rejected"]);
        if (args.dispositions !== undefined && !Array.isArray(args.dispositions)) throw new Error("dispositions must be an array");
        const requestedDispositions = Array.isArray(args.dispositions) ? args.dispositions : [];
        if (requestedDispositions.length > 5 || requestedDispositions.some((value) => !allowedDispositions.has(value))) {
          throw new Error("dispositions contains an unsupported contract-surface disposition");
        }
        const dispositions = requestedDispositions.length ? new Set(requestedDispositions) : null;
        if (args.chainIds !== undefined && (!Array.isArray(args.chainIds) || args.chainIds.length > 20 || args.chainIds.some((value) => !Number.isInteger(value)))) {
          throw new Error("chainIds must contain no more than 20 integer chain identifiers");
        }
        const chainIds = Array.isArray(args.chainIds) && args.chainIds.length
          ? new Set(args.chainIds)
          : null;
        const minimumConfidence = boundedInteger(args.minimumConfidence, 0, 0, 100) / 100;
        const maxResults = boundedInteger(args.maxResults, 100, 1, 200);
        const matchedClaims = surface.claims.filter((claim) => (
          (!dispositions || dispositions.has(claim.disposition))
          && (!chainIds || chainIds.has(claim.chainId))
          && claim.confidence >= minimumConfidence
        ));
        return {
          schemaVersion: surface.schemaVersion,
          sourceSummary: surface.summary,
          query: {
            dispositions: dispositions ? [...dispositions] : null,
            chainIds: chainIds ? [...chainIds].sort((left, right) => left - right) : null,
            minimumConfidence,
            maxResults,
          },
          matchedCount: matchedClaims.length,
          returnedCount: Math.min(maxResults, matchedClaims.length),
          truncated: matchedClaims.length > maxResults,
          ownershipPolicy: surface.ownershipPolicy,
          artifactRefs: surface.artifactRefs,
          claims: matchedClaims.slice(0, maxResults),
        };
      }
      case "knowledge_graph_query": {
        const graph = await convex.query(context.graphApi.getForRun, { runId: validateRunId(args.runId) });
        if (!graph) return { snapshot: null, nodes: [], edges: [], message: "Knowledge graph is not available for this run" };
        const query = args.query === undefined ? null : requireString(args.query, "query", 200).toLowerCase();
        const kind = args.kind === undefined ? null : requireString(args.kind, "kind", 80);
        const relation = args.relation === undefined ? null : requireString(args.relation, "relation", 100);
        const nodeKey = args.nodeKey === undefined ? null : requireString(args.nodeKey, "nodeKey", 300);
        const maxNodes = boundedInteger(args.maxNodes, 100, 1, 200);
        const maxEdges = boundedInteger(args.maxEdges, 200, 1, 500);
        const edges = graph.edges.filter((edge) => (!relation || edge.relation === relation) && (!nodeKey || edge.fromKey === nodeKey || edge.toKey === nodeKey));
        const connectedKeys = new Set(edges.flatMap((edge) => [edge.fromKey, edge.toKey]));
        const nodes = graph.nodes.filter((node) => {
          if (kind && node.kind !== kind) return false;
          if (nodeKey && node.key !== nodeKey && !connectedKeys.has(node.key)) return false;
          if (!query) return true;
          return `${node.key}\n${node.label}\n${node.summary ?? ""}`.toLowerCase().includes(query);
        });
        const selectedNodes = nodes.slice(0, maxNodes);
        const selectedKeys = new Set(selectedNodes.map((node) => node.key));
        const selectedEdges = edges.filter((edge) => selectedKeys.has(edge.fromKey) || selectedKeys.has(edge.toKey)).slice(0, maxEdges);
        return {
          snapshot: graph.snapshot,
          nodes: selectedNodes,
          edges: selectedEdges,
          totals: { nodes: graph.snapshot.nodeCount, edges: graph.snapshot.edgeCount },
          truncated: graph.truncated || nodes.length > selectedNodes.length || edges.length > selectedEdges.length,
        };
      }
      case "artifact_read": {
        const artifact = details.artifacts.find((entry) => entry._id === args.artifactId);
        if (!artifact) throw new Error("Artifact does not belong to this DAO run");
        if (artifact.size > MAX_ARTIFACT_BYTES) {
          throw new Error(`Artifact is too large to return directly (${artifact.size} bytes); inspect ${artifact.relativePath} in the mounted analysis workspace`);
        }
        const absolutePath = await safeArtifactPath(analysisRoot, artifact.relativePath);
        const content = await readFile(absolutePath, "utf8");
        return { artifact: artifactSummary(artifact), content };
      }
      default:
        throw new Error(`Unknown DAO capability: ${name}`);
    }
  }

  async function executeForAgent(name, args = {}, { toolRunId = `tool-run-${randomUUID()}` } = {}) {
    const startedAt = Date.now();
    if (typeof toolRunId !== "string" || !/^tool-run-[0-9a-f-]{36}$/i.test(toolRunId)) throw new Error("Invalid toolRunId");
    const value = await execute(name, args);
    let result;
    switch (name) {
      case "run_get_context":
        result = {
          run: value.run,
          dao: value.dao,
          repositories: value.sources,
          rpcProviders: context.rpcProviders.describe(value.run.chainIds, { daoId: value.run.daoId }),
          phases: value.phases,
          recentEvents: value.events.slice(-50),
          artifacts: value.artifacts.map(artifactSummary),
          manifest: value.manifest
            ? {
                id: value.manifest._id,
                manifestVersion: value.manifest.manifestVersion,
                contentHash: value.manifest.contentHash,
                createdAt: value.manifest.createdAt,
              }
            : null,
        };
        break;
      case "build_compile":
        result = summarizeCompile(value);
        break;
      case "analysis_slither":
        result = summarizeSlither(value);
        break;
      default:
        result = value;
    }
    return {
      toolRunId,
      capability: name,
      status: "completed",
      startedAt,
      completedAt: Date.now(),
      result,
    };
  }

  return { definitions: CAPABILITY_DEFINITIONS, execute, executeForAgent };
}
