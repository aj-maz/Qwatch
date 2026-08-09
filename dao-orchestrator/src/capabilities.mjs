import { randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { postJson } from "./lib.mjs";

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
    name: "repository_search",
    description:
      "Search the complete pinned DAO repository with ripgrep. Returns exact paths, lines, columns, and matching text; use it before reading relevant files.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string" },
        query: { type: "string", minLength: 1, maxLength: 500 },
        path: { type: "string", description: "Optional repository-relative file or directory" },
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
    name: "build_compile",
    description:
      "Compile the pinned DAO repository in the isolated repository runner. Returns a bounded summary and a content-hashed artifact reference.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string" } },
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

export function createCapabilityService({ context, convex, analysisRoot = "/analysis", postJsonImpl = postJson }) {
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
        return await runnerCall(details, "/tasks/compile");
      case "repository_facts":
        return await runnerCall(details, "/tasks/facts", {
          artifactIds: Array.isArray(args.artifactIds) ? args.artifactIds.filter((id) => typeof id === "string").slice(0, 2_000) : [],
        });
      case "analysis_slither":
        return await runnerCall(details, "/capabilities/analysis/slither");
      case "repository_search":
        return await runnerCall(details, "/capabilities/repository/search", {
          query: requireString(args.query, "query", 500),
          path: args.path === undefined ? undefined : requireString(args.path, "path", 1_000),
          glob: args.glob === undefined ? undefined : requireString(args.glob, "glob", 500),
          maxResults: boundedInteger(args.maxResults, 100, 1, 200),
        }, 2 * 60_000);
      case "repository_read":
        return await runnerCall(details, "/capabilities/repository/read", {
          path: requireString(args.path, "path", 1_000),
          startLine: boundedInteger(args.startLine, 1, 1, 10_000_000),
          maxLines: boundedInteger(args.maxLines, 200, 1, 500),
        }, 2 * 60_000);
      case "run_get_context":
        return details;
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
