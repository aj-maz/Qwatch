import { hostname } from "node:os";
import { createServer } from "node:http";

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

import { createCapabilityService } from "./capabilities.mjs";
import { postCoreMirrorEvent, postCoreShadowDocument } from "./core-mirror.mjs";
import { PHASES, readArtifact, writeArtifact } from "./lib.mjs";
import { createRpcProviderRegistry } from "./rpc-providers.mjs";
import * as phaseHandlers from "./phases.mjs";

const requiredEnvironment = [
  "CONVEX_URL",
  "DAO_SERVICE_TOKEN",
  "AGENT_API_URL",
  "INTERNAL_AGENT_TOKEN",
  "DAO_CAPABILITY_TOKEN",
  "REPO_RUNNER_URL",
];
for (const name of requiredEnvironment) if (!process.env[name]) throw new Error(`${name} is required`);

const port = Number(process.env.PORT ?? 4700);
const pollMs = Number(process.env.POLL_MS ?? 2_000);
const leaseMs = 60_000;
const maxConcurrentRuns = Math.max(1, Math.min(8, Number(process.env.MAX_CONCURRENT_RUNS ?? 4)));
const acceptNewRuns = process.env.LEGACY_ACCEPT_NEW_RUNS !== "false";
// A container owns its leases across node --watch/process restarts. Active run IDs
// prevent the same live process from reclaiming work it is already executing.
const workerId = process.env.WORKER_ID ?? hostname();
const convex = new ConvexHttpClient(process.env.CONVEX_URL);
const activeRunIds = new Set();
const persistedRpcProviders = await convex.query(api.rpcProviders.listForRegistry, { token: process.env.DAO_SERVICE_TOKEN });
const rpcProviders = createRpcProviderRegistry({
  configuredUrls: JSON.parse(process.env.RPC_URLS_JSON ?? "{}"),
  persistedProviders: persistedRpcProviders,
});

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function requestSystemRepair({ runId, phase, error }) {
  if (process.env.QWATCH_SYSTEM_REPAIR_ENABLED === "false") return;
  const response = await fetch(`${process.env.AGENT_API_URL.replace(/\/$/, "")}/internal/system-repairs`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-qwatch-internal-token": process.env.INTERNAL_AGENT_TOKEN },
    body: JSON.stringify({ runId, phase, message: String(error?.message ?? error).slice(0, 4_000), stack: String(error?.stack ?? "").slice(0, 8_000) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`System repair request returned ${response.status}`);
}

async function mirrorRunDocuments(runId, label) {
  const details = await convex.query(api.daoRuns.get, { runId });
  if (!details) return;
  const timestamp = details.run.updatedAt ?? Date.now();
  const options = { url: process.env.CORE_SHADOW_URL, token: process.env.CORE_MIRROR_TOKEN, mutationKey: `${label}:${timestamp}`, correlationId: `run:${runId}` };
  const entries = [["daos", details.dao], ["daoRuns", details.run], ...details.sources.map((document) => ["runEvidenceSources", document]), ...details.phases.map((document) => ["runPhases", document]), ...details.events.map((document) => ["runEvents", document]), ...details.artifacts.map((document) => ["artifacts", document]), ["manifests", details.manifest]];
  for (const [table, document] of entries) await postCoreShadowDocument({ ...options, table, document });
}

function graphWriteBatches(items, { maxItems, maxBytes = 180_000 }) {
  const batches = [];
  let batch = [];
  let bytes = 2;
  for (const item of items) {
    const itemBytes = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (batch.length > 0 && (batch.length >= maxItems || bytes + itemBytes > maxBytes)) {
      batches.push(batch);
      batch = [];
      bytes = 2;
    }
    batch.push(item);
    bytes += itemBytes;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

async function graphMutationWithBackoff(operation) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!/TooManyWrites|write rate/i.test(error.message ?? "") || attempt === 4) throw error;
      await wait(250 * (2 ** attempt));
    }
  }
  throw lastError;
}

const context = {
  workerId,
  daoServiceToken: process.env.DAO_SERVICE_TOKEN,
  agentApiUrl: process.env.AGENT_API_URL,
  internalAgentToken: process.env.INTERNAL_AGENT_TOKEN,
  capabilityToken: process.env.DAO_CAPABILITY_TOKEN,
  repoRunnerUrl: process.env.REPO_RUNNER_URL,
  coreGatewayToken: process.env.CORE_MIRROR_TOKEN,
  daoApi: api.daoRuns,
  graphApi: api.knowledgeGraph,
  rpcApi: api.rpcProviders,
  rpcProviders,
  rpcDiscoveryEnabled: process.env.RPC_DISCOVERY_ENABLED !== "false",
  async updateSourcePins(runId, sources) {
    await convex.mutation(api.daoRuns.updateSourcePins, {
      token: this.daoServiceToken,
      runId,
      workerId: this.workerId,
      sources,
      now: Date.now(),
    });
    await mirrorRunDocuments(runId, "source-pins-updated").catch((error) => console.error("Core run shadow mirror failed", error));
  },
  async updateRun(runId, values) {
    await convex.mutation(api.daoRuns.updateRun, {
      token: this.daoServiceToken,
      runId,
      workerId: this.workerId,
      now: Date.now(),
      ...values,
    });
    await mirrorRunDocuments(runId, "run-updated").catch((error) => console.error("Core run shadow mirror failed", error));
  },
  async getPreviousManifest(runId) {
    return await convex.query(api.daoRuns.previousManifest, { runId });
  },
  async persistKnowledgeGraph(run, graph, artifact, { stage = "enriched", parentSnapshotId } = {}) {
    const now = Date.now();
    const snapshotId = await convex.mutation(api.knowledgeGraph.begin, {
      token: this.daoServiceToken,
      runId: run._id,
      workerId: this.workerId,
      schemaVersion: graph.schemaVersion,
      stage,
      sourceRevisionHash: graph.sourceRevisionHash,
      parentSnapshotId,
      now,
    });
    try {
      for (const nodes of graphWriteBatches(graph.nodes, { maxItems: 40 })) {
        await graphMutationWithBackoff(() => convex.mutation(api.knowledgeGraph.appendNodes, {
          token: this.daoServiceToken,
          runId: run._id,
          workerId: this.workerId,
          snapshotId,
          nodes: JSON.parse(JSON.stringify(nodes)),
          now: Date.now(),
        }));
        await wait(100);
      }
      for (const edges of graphWriteBatches(graph.edges, { maxItems: 50 })) {
        await graphMutationWithBackoff(() => convex.mutation(api.knowledgeGraph.appendEdges, {
          token: this.daoServiceToken,
          runId: run._id,
          workerId: this.workerId,
          snapshotId,
          edges: JSON.parse(JSON.stringify(edges)),
          now: Date.now(),
        }));
        await wait(100);
      }
      for (const uncertainties of graphWriteBatches(graph.uncertainties ?? [], { maxItems: 25, maxBytes: 100_000 })) {
        await graphMutationWithBackoff(() => convex.mutation(api.knowledgeGraph.appendUncertainties, {
          token: this.daoServiceToken,
          runId: run._id,
          workerId: this.workerId,
          snapshotId,
          uncertainties: JSON.parse(JSON.stringify(uncertainties)),
          now: Date.now(),
        }));
        await wait(100);
      }
      await graphMutationWithBackoff(() => convex.mutation(api.knowledgeGraph.complete, {
        token: this.daoServiceToken,
        runId: run._id,
        workerId: this.workerId,
        snapshotId,
        summary: graph.summary,
        contentHash: artifact.contentHash,
        artifactPath: artifact.relativePath,
        nodeCount: graph.nodes.length,
        edgeCount: graph.edges.length,
        uncertaintyCount: graph.uncertainties?.length ?? 0,
        now: Date.now(),
      }));
      await postCoreMirrorEvent({
        url: process.env.CORE_MIRROR_URL,
        token: process.env.CORE_MIRROR_TOKEN,
        event: {
          eventType: "graph.snapshot.published",
          scope: { kind: "run", id: run._id },
          correlationId: `graph:${run._id}:${snapshotId}`,
          payload: {
            daoId: run.daoId,
            runId: run._id,
            snapshotId,
            stage,
            schemaVersion: graph.schemaVersion,
            sourceRevisionHash: graph.sourceRevisionHash,
            contentHash: artifact.contentHash,
            artifactPath: artifact.relativePath,
            nodeCount: graph.nodes.length,
            edgeCount: graph.edges.length,
            uncertaintyCount: graph.uncertainties?.length ?? 0,
          },
        },
      }).catch((error) => console.error("Core graph publication mirror failed", error));
      await mirrorRunDocuments(run._id, "graph-published").catch((error) => console.error("Core graph shadow mirror failed", error));
      return snapshotId;
    } catch (error) {
      await convex.mutation(api.knowledgeGraph.failSnapshot, {
        token: this.daoServiceToken,
        runId: run._id,
        workerId: this.workerId,
        snapshotId,
        error: error.message ?? "Graph snapshot publication failed",
        now: Date.now(),
      }).catch(() => {});
      throw error;
    }
  },
  async startGraphJob(run, job, cacheHit) {
    return await convex.mutation(api.knowledgeGraph.startJob, {
      token: this.daoServiceToken,
      runId: run._id,
      workerId: this.workerId,
      jobKey: job.key,
      inputHash: job.inputHash,
      sourceRevisionHash: job.payload.sourceRevisionHash,
      scope: job.payload.scope,
      cacheHit,
      now: Date.now(),
    });
  },
  async completeGraphJob(run, job, artifact, cacheHit) {
    await convex.mutation(api.knowledgeGraph.completeJob, {
      token: this.daoServiceToken,
      runId: run._id,
      workerId: this.workerId,
      jobKey: job.key,
      outputContentHash: artifact.contentHash,
      outputArtifactPath: artifact.relativePath,
      cacheHit,
      now: Date.now(),
    });
  },
  async failGraphJob(run, job, error) {
    await convex.mutation(api.knowledgeGraph.failJob, {
      token: this.daoServiceToken,
      runId: run._id,
      workerId: this.workerId,
      jobKey: job.key,
      error: error.message ?? "Graph enrichment job failed",
      now: Date.now(),
    });
  },
};

const capabilities = createCapabilityService({ context, convex });
context.callCapability = async (name, args) => await capabilities.execute(name, args);

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

async function readJson(request, maxBytes = 128 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Capability request body is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new Error("Capability request must be valid JSON");
  }
}

function requireCapabilityClient(request) {
  if (request.headers["x-qwatch-internal-token"] !== context.capabilityToken) {
    const error = new Error("Unauthorized capability request");
    error.status = 401;
    throw error;
  }
}

async function addEvent(runId, phase, kind, message, payload) {
  await convex.mutation(api.daoRuns.addEvent, {
    token: context.daoServiceToken,
    runId,
    workerId,
    phase,
    kind,
    message,
    payload,
    now: Date.now(),
  });
}

async function saveArtifact(runId, phase, kind, artifact) {
  return await convex.mutation(api.daoRuns.addArtifact, {
    token: context.daoServiceToken,
    runId,
    workerId,
    phase,
    kind,
    contentHash: artifact.contentHash,
    relativePath: artifact.relativePath,
    mimeType: artifact.mimeType,
    size: artifact.size,
    schemaVersion: "1",
    now: Date.now(),
  });
}

async function setPhase(runId, phase, status, progress, values = {}) {
  await convex.mutation(api.daoRuns.setPhase, {
    token: context.daoServiceToken,
    runId,
    workerId,
    phase,
    status,
    progress,
    now: Date.now(),
    ...values,
  });
}

async function executePhase(run, phase, index) {
  const startProgress = Math.round((index / PHASES.length) * 100);
  const endProgress = Math.round(((index + 1) / PHASES.length) * 100);
  await setPhase(run._id, phase, "running", startProgress);
  await addEvent(run._id, phase, "info", `Starting ${phase} phase`);
  const result = await phaseHandlers[phase](context, run);
  if (result.warnings?.length) {
    run.warnings = [...new Set([...(run.warnings ?? []), ...result.warnings])];
    await context.updateRun(run._id, { warnings: run.warnings });
  }
  const artifactId = await saveArtifact(run._id, phase, phase, result.artifact);
  const finalStatus = result.skipped ? "skipped" : "completed";
  await setPhase(run._id, phase, finalStatus, endProgress, {
    outputArtifactId: artifactId,
    inputHash: result.artifact.contentHash,
    warnings: result.warnings ?? [],
  });
  await addEvent(run._id, phase, result.skipped ? "warning" : "success", result.skipped ? `Skipped ${phase}: ${result.skipReason}` : `Completed ${phase} phase`, {
    artifactId,
    warnings: result.warnings?.length ?? 0,
  });
  return result;
}

async function seedReverificationCheckpoints(run) {
  if (!run.reuseParentEvidence || !run.parentRunId) return;
  const parent = await convex.query(api.daoRuns.get, { runId: run.parentRunId });
  if (!parent) return;
  const checkpoints = [
    { phase: "intake", filename: "repo-profile.json", progress: Math.round(((PHASES.indexOf("intake") + 1) / PHASES.length) * 100) },
    { phase: "extraction", filename: "address-candidates.json", progress: Math.round(((PHASES.indexOf("extraction") + 1) / PHASES.length) * 100) },
  ];
  for (const checkpoint of checkpoints) {
    const current = await convex.query(api.daoRuns.get, { runId: run._id });
    const phase = current?.phases.find((entry) => entry.name === checkpoint.phase);
    if (phase?.status === "completed") continue;
    const value = await readArtifact(parent.run._id, checkpoint.phase, checkpoint.filename);
    const artifact = await writeArtifact(run._id, checkpoint.phase, checkpoint.filename, value);
    const artifactId = await saveArtifact(run._id, checkpoint.phase, checkpoint.phase, artifact);
    await setPhase(run._id, checkpoint.phase, "completed", checkpoint.progress, {
      outputArtifactId: artifactId,
      inputHash: artifact.contentHash,
      warnings: value.warnings ?? [],
    });
    await addEvent(run._id, checkpoint.phase, "success", `Reused pinned ${checkpoint.phase} evidence from parent run`, { parentRunId: parent.run._id, artifactId });
  }
  await context.updateRun(run._id, {
    commitSha: parent.run.commitSha,
    chainIds: parent.run.chainIds,
    executionPlan: parent.run.executionPlan,
    warnings: [...new Set([...(run.warnings ?? []), "Reused immutable intake and extraction checkpoints from the parent run"])],
  });
  run.commitSha = parent.run.commitSha;
  run.chainIds = parent.run.chainIds;
  run.executionPlan = parent.run.executionPlan;
}

async function processRun(run) {
  activeRunIds.add(run._id);
  let currentPhase = run.currentPhase ?? null;
  const heartbeat = setInterval(() => {
    convex
      .mutation(api.daoRuns.heartbeat, {
        token: context.daoServiceToken,
        runId: run._id,
        workerId,
        now: Date.now(),
        leaseMs,
      })
      .catch((error) => console.error("Run heartbeat failed", error));
  }, leaseMs / 3);

  try {
    await seedReverificationCheckpoints(run);
    const details = await convex.query(api.daoRuns.get, { runId: run._id });
    run.sources = details.sources ?? [];
    for (let index = 0; index < PHASES.length; index += 1) {
      const phase = PHASES[index];
      currentPhase = phase;
      const existing = details.phases.find((entry) => entry.name === phase);
      if (existing?.status === "completed") {
        try {
          const filename = {
            intake: "repo-profile.json",
            extraction: "address-candidates.json",
            resolution: "onchain-resolution.json",
            matching: "bytecode-matches.json",
            facts: "fact-tables.json",
            interpretation: "annotations.json",
            graph: "knowledge-graph.json",
            assembly: "manifest.json",
          }[phase];
          await readArtifact(run._id, phase, filename);
          continue;
        } catch {
          await addEvent(run._id, phase, "warning", `Checkpoint for ${phase} was missing; rebuilding it`);
        }
      }
      const result = await executePhase(run, phase, index);
      if (phase === "assembly") {
        await convex.mutation(api.daoRuns.complete, {
          token: context.daoServiceToken,
          runId: run._id,
          workerId,
          manifestVersion: result.value.manifest.manifest_version,
          manifest: result.value.manifest,
          reportMarkdown: result.value.reportMarkdown,
          contentHash: result.value.contentHash,
          warnings: result.warnings,
          now: Date.now(),
        });
      }
    }
  } catch (error) {
    console.error(error);
    if (currentPhase) {
      await setPhase(run._id, currentPhase, "failed", run.progress, { error: error.message || "Phase failed" }).catch(
        (phaseError) => console.error("Could not mark phase failed", phaseError),
      );
    }
    await convex.mutation(api.daoRuns.fail, {
      token: context.daoServiceToken,
      runId: run._id,
      workerId,
      error: error.message || "DAO analysis failed",
      now: Date.now(),
    });
    if (currentPhase) await requestSystemRepair({ runId: run._id, phase: currentPhase, error }).catch((repairError) => console.error("Could not request system repair", repairError));
  } finally {
    clearInterval(heartbeat);
    activeRunIds.delete(run._id);
  }
}

async function workLoop() {
  while (true) {
    try {
      while (acceptNewRuns && activeRunIds.size < maxConcurrentRuns) {
        const run = await convex.mutation(api.daoRuns.claimNext, {
          token: context.daoServiceToken,
          workerId,
          now: Date.now(),
          leaseMs,
          activeRunIds: [...activeRunIds],
        });
        if (!run) break;
        void processRun(run).catch((error) => console.error("Uncaught run processor failure", error));
      }
    } catch (error) {
      console.error("DAO worker loop failed", error);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
  try {
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { ok: true, workerId, activeRunIds: [...activeRunIds], maxConcurrentRuns, acceptNewRuns });
      return;
    }
    if (request.method === "GET" && url.pathname === "/internal/capabilities") {
      requireCapabilityClient(request);
      sendJson(response, 200, { capabilities: capabilities.definitions });
      return;
    }
    if (request.method === "POST" && url.pathname === "/internal/capabilities/call") {
      requireCapabilityClient(request);
      const body = await readJson(request);
      if (typeof body.name !== "string") throw new Error("Capability name is required");
      const rpcRegistration = body.name === "rpc_provider_register" || body.name === "rpc_provider_register_public";
      const startedAt = Date.now();
      if (rpcRegistration) {
        console.info("RPC provider registration started", {
          capability: body.name,
          runId: body.arguments?.runId,
          expectedChainId: body.arguments?.expectedChainId,
        });
      }
      const result = await capabilities.executeForAgent(body.name, body.arguments ?? {}, { toolRunId: body.toolRunId });
      if (rpcRegistration) {
        console.info("RPC provider registration completed", {
          capability: body.name,
          runId: body.arguments?.runId,
          durationMs: Date.now() - startedAt,
        });
      }
      sendJson(response, 200, result);
      return;
    }
    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    const status = Number(error.status) || (/^(Invalid|Expected|Unknown|Artifact|DAO analysis run|Capability|query|path|maxResults|startLine)/.test(error.message) ? 400 : 500);
    console.error("Capability request failed", error);
    sendJson(response, status, { error: error.message || "Capability request failed" });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Qwatch DAO orchestrator listening on http://0.0.0.0:${port}`);
  void workLoop();
});
