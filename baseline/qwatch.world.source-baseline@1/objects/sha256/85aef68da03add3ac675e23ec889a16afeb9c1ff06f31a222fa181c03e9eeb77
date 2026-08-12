import { randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { postJson } from "./lib.mjs";
import { readGovernanceProposal } from "./governance-proposals.mjs";

const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{6,128}$/;
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;

export const CAPABILITY_DEFINITIONS = [
  {
    name: "run_get_context",
    description:
      "Get the pinned repository, current phase state, warnings, chain snapshots, execution plan, and available artifacts for a DAO analysis run.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string", description: "Qwatch DAO run identifier" } },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "rpc_provider_status",
    description:
      "List and optionally probe eligible read-only RPC providers for the run's chains. Returns sanitized provenance, selection, reported chain IDs, and current block numbers without exposing endpoint credentials.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        chainIds: { type: "array", items: { type: "integer" }, maxItems: 20 },
        probe: { type: "boolean", default: true },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "rpc_provider_register",
    description:
      "Validate and save a user-supplied read-only RPC provider. Prefer an opaque secretRef supplied in the current user turn; a direct endpoint is a fallback. The full endpoint is never returned.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        secretRef: { type: "string", description: "Opaque rpc-secret reference supplied by Qwatch chat ingress" },
        endpoint: { type: "string", description: "Direct HTTP(S) endpoint fallback; never repeat it in prose" },
        expectedChainId: { type: "integer" },
        scope: { type: "string", enum: ["global", "dao"], default: "global" },
        prefer: { type: "boolean", default: true },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "rpc_provider_register_public",
    description:
      "Validate and cache an HTTPS public RPC candidate found in official chain documentation. Requires the direct official documentation URL as provenance.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        endpoint: { type: "string" },
        expectedChainId: { type: "integer" },
        documentationUrl: { type: "string" },
      },
      required: ["runId", "endpoint", "expectedChainId", "documentationUrl"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "rpc_provider_forget",
    description:
      "Forget a user-provided RPC endpoint by provider ID. Deletes the usable endpoint while retaining credential-free historical provenance.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string" }, providerId: { type: "string" } },
      required: ["runId", "providerId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "governance_proposal_read",
    description:
      "Retrieve a Tally governance proposal's complete executable payload from bounded page data, then independently verify its state, ProposalCreated event, target bytecode, and EIP-1967 proxy slots through a supported read-only chain RPC.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "Qwatch DAO run identifier used to anchor the investigation" },
        proposalUrl: { type: "string", description: "Exact https://www.tally.xyz/gov/{slug}/proposal/{id} URL" },
      },
      required: ["runId", "proposalUrl"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "repository_search",
    description:
      "Search the complete pinned DAO repository with ripgrep. Returns exact paths, lines, columns, and matching text; use it before reading relevant files.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        query: { type: "string", minLength: 1, maxLength: 500 },
        path: { type: "string", description: "Optional repository-relative file or directory" },
        workspaceKey: { type: "string", description: "Optional repository workspace key. Omit to search every repository in the investigation." },
        glob: { type: "string", description: "Optional ripgrep glob such as **/*.sol" },
        maxResults: { type: "integer", minimum: 1, maximum: 200, default: 100 },
      },
      required: ["runId", "query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "repository_read",
    description:
      "Read an exact line range from a file in the complete pinned DAO repository. Symlinks and paths outside the run workspace are rejected.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        path: { type: "string", minLength: 1 },
        workspaceKey: { type: "string", description: "Repository workspace key. Defaults to the primary contract repository." },
        startLine: { type: "integer", minimum: 1, default: 1 },
        maxLines: { type: "integer", minimum: 1, maximum: 500, default: 200 },
      },
      required: ["runId", "path"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "artifact_read",
    description:
      "Read a content-hashed analysis artifact that belongs to the selected DAO run. Use run_get_context to discover artifact IDs.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        artifactId: { type: "string" },
      },
      required: ["runId", "artifactId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "evidence_repository_add",
    description:
      "Persist a related public GitHub repository as protocol evidence and create a queued successor investigation containing the complete repository set. Use when the user supplies or confirms a relevant contracts, deployment, subgraph, SDK, documentation, governance, or application repository.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        repoUrl: { type: "string", description: "Public GitHub repository URL" },
        role: { type: "string", enum: ["contract_source", "deployment_registry", "subgraph", "sdk", "documentation", "governance", "application", "unknown"] },
        discoveredFrom: { type: "string", description: "Short provenance statement, such as a user message or repository link" },
      },
      required: ["runId", "repoUrl", "role"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "investigation_reverify",
    description:
      "Create and queue an immutable successor investigation over the exact pinned repository set. Use when new provider availability, compiler support, or corrected analysis logic makes previously skipped deterministic verification runnable.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        reason: { type: "string", minLength: 1, maxLength: 500 },
      },
      required: ["runId", "reason"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "knowledge_graph_query",
    description:
      "Query the validated, evidence-backed protocol knowledge graph for contracts, functions, roles, mechanisms, assets, risks, findings, and their relationships.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        query: { type: "string", description: "Optional case-insensitive label, summary, or key search" },
        kind: { type: "string", description: "Optional exact node kind" },
        relation: { type: "string", description: "Optional exact edge relation" },
        nodeKey: { type: "string", description: "Optional node key whose incoming and outgoing relationships should be returned" },
        maxNodes: { type: "integer", minimum: 1, maximum: 200, default: 100 },
        maxEdges: { type: "integer", minimum: 1, maximum: 500, default: 200 },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "build_compile",
    description:
      "Compile the pinned DAO repository in the isolated repository runner. Returns a bounded summary and a content-hashed artifact reference.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        evmVersion: { type: "string", enum: ["homestead", "tangerineWhistle", "spuriousDragon", "byzantium", "constantinople", "petersburg", "istanbul", "berlin", "london", "paris", "shanghai", "cancun", "prague"] },
        optimizerRuns: { type: "integer", minimum: 0, maximum: 10000000 },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "analysis_slither",
    description:
      "Run Slither against the pinned DAO repository in the isolated repository runner and return evidence-linked detector results.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string" } },
      required: ["runId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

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
  return { "X-Qwatch-Runner-Token": context.runnerToken };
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

  async function executeForAgent(name, args = {}) {
    const startedAt = Date.now();
    const toolRunId = randomUUID();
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
