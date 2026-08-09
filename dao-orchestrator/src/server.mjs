import { hostname } from "node:os";
import { createServer } from "node:http";

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

import { createCapabilityService } from "./capabilities.mjs";
import { PHASES, readArtifact } from "./lib.mjs";
import * as phaseHandlers from "./phases.mjs";

const requiredEnvironment = [
  "CONVEX_URL",
  "DAO_SERVICE_TOKEN",
  "AGENT_API_URL",
  "INTERNAL_AGENT_TOKEN",
  "DAO_CAPABILITY_TOKEN",
  "REPO_RUNNER_URL",
  "RUNNER_TOKEN",
];
for (const name of requiredEnvironment) if (!process.env[name]) throw new Error(`${name} is required`);

const port = Number(process.env.PORT ?? 4700);
const pollMs = Number(process.env.POLL_MS ?? 2_000);
const leaseMs = 60_000;
const workerId = process.env.WORKER_ID ?? `${hostname()}-${process.pid}`;
const convex = new ConvexHttpClient(process.env.CONVEX_URL);
let activeRunId = null;

const context = {
  workerId,
  daoServiceToken: process.env.DAO_SERVICE_TOKEN,
  agentApiUrl: process.env.AGENT_API_URL,
  internalAgentToken: process.env.INTERNAL_AGENT_TOKEN,
  capabilityToken: process.env.DAO_CAPABILITY_TOKEN,
  repoRunnerUrl: process.env.REPO_RUNNER_URL,
  runnerToken: process.env.RUNNER_TOKEN,
  daoApi: api.daoRuns,
  rpcUrls: JSON.parse(process.env.RPC_URLS_JSON ?? "{}"),
  async updateRun(runId, values) {
    await convex.mutation(api.daoRuns.updateRun, {
      token: this.daoServiceToken,
      runId,
      workerId: this.workerId,
      now: Date.now(),
      ...values,
    });
  },
  async getPreviousManifest(runId) {
    return await convex.query(api.daoRuns.previousManifest, { runId });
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

async function processRun(run) {
  activeRunId = run._id;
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
    const details = await convex.query(api.daoRuns.get, { runId: run._id });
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
  } finally {
    clearInterval(heartbeat);
    activeRunId = null;
  }
}

async function workLoop() {
  while (true) {
    try {
      const run = await convex.mutation(api.daoRuns.claimNext, {
        token: context.daoServiceToken,
        workerId,
        now: Date.now(),
        leaseMs,
      });
      if (run) await processRun(run);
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
      sendJson(response, 200, { ok: true, workerId, activeRunId });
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
      sendJson(response, 200, await capabilities.executeForAgent(body.name, body.arguments ?? {}));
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
