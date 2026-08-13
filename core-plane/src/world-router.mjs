import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

import { listAgentRunActivity, listRecoverableAgentRuns, recordAgentRunUpdate } from "./agent-run-store.mjs";
import { publishRunnerArtifact } from "./fabric-runner.mjs";
import { publishShadowMutation } from "./shadow-projection.mjs";
import { isCompatibilityRoute } from "./compatibility-contract.mjs";

const MAX_MIRROR_BODY_BYTES = 2 * 1024 * 1024;
const HOP_BY_HOP_HEADERS = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding", "upgrade"]);

const ROUTE_EVENTS = [
  [/^POST \/chat$/, "conversation.message.received"],
  [/^POST \/graph\/ask$/, "graph.question.received"],
  [/^POST \/dashboards\/generate$/, "dashboard.generate.requested"],
  [/^POST \/feedback$/, "admin.feedback.received"],
  [/^POST \/learning-proposals\/[^/]+\/review$/, "learning.reviewed"],
  [/^POST \/admin-input-requests\/[^/]+\/dismiss$/, "admin.input.dismissed"],
  [/^POST \/daos\/from-github-organization$/, "github.organization.submitted"],
  [/^POST \/daos$/, "dao.create.requested"],
  [/^POST \/daos\/[^/]+\/repositories$/, "dao.repositories.added"],
  [/^POST \/daos\/[^/]+\/(?:runs|analyze)$/, "dao.analysis.requested"],
  [/^POST \/bootstrap\/runs$/, "dao.analysis.requested"],
  [/^POST \/bootstrap\/runs\/[^/]+\/retry$/, "run.retry.requested"],
  [/^POST \/bootstrap\/runs\/[^/]+\/repositories$/, "evidence.repository.added"],
  [/^POST \/bootstrap\/runs\/[^/]+\/reverify$/, "investigation.reverify.requested"],
  [/^POST \/bootstrap\/runs\/[^/]+\/cancel$/, "run.cancel.requested"],
  [/^POST \/bootstrap\/runs\/[^/]+\/graph\/rebuild$/, "graph.rebuild.requested"],
  [/^POST \/conversations$/, "conversation.created"],
  [/^POST \/feedback\/interpret$/, "feedback.interpretation.requested"],
];

const INTERNAL_EVENT_FIELDS = {
  "graph.snapshot.published": new Set([
    "daoId",
    "runId",
    "snapshotId",
    "stage",
    "schemaVersion",
    "sourceRevisionHash",
    "contentHash",
    "artifactPath",
    "nodeCount",
    "edgeCount",
    "uncertaintyCount",
  ]),
};

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function routeEvent(method, pathname) {
  const key = `${method} ${pathname}`;
  return ROUTE_EVENTS.find(([pattern]) => pattern.test(key))?.[1] ?? null;
}

function copyHeaders(headers, additions = {}) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP_HEADERS.has(name.toLowerCase()) && value !== undefined) result[name] = value;
  }
  return { ...result, ...additions };
}

function returnedReferences(responseBytes) {
  try {
    const value = JSON.parse(responseBytes.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, entry]) => /(?:Id|Ids)$/.test(key) && (typeof entry === "string" || (Array.isArray(entry) && entry.every((item) => typeof item === "string"))))
        .slice(0, 20),
    );
  } catch {
    return {};
  }
}

async function collectRequest(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_MIRROR_BODY_BYTES) throw new Error("World Router request body exceeds the compatibility bound");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function constantTimeEqual(left, right) {
  const leftBytes = Buffer.from(left ?? "");
  const rightBytes = Buffer.from(right ?? "");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function internalEventInput(bytes, expectedToken, authorization) {
  if (!expectedToken || !constantTimeEqual(authorization, `Bearer ${expectedToken}`)) {
    return { status: 401, error: "Unauthorized" };
  }
  let input;
  try {
    input = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { status: 400, error: "Invalid JSON" };
  }
  const allowedFields = INTERNAL_EVENT_FIELDS[input?.eventType];
  if (!allowedFields) return { status: 400, error: "Unsupported Core mirror event" };
  if (!input.scope || !["dao", "case", "run"].includes(input.scope.kind) || typeof input.scope.id !== "string" || !input.scope.id) {
    return { status: 400, error: "Invalid Core event scope" };
  }
  if (typeof input.correlationId !== "string" || !input.correlationId) return { status: 400, error: "correlationId is required" };
  if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) return { status: 400, error: "payload must be an object" };
  if (Object.keys(input.payload).some((field) => !allowedFields.has(field))) return { status: 400, error: "Unexpected Core event payload field" };
  if (input.eventType === "graph.snapshot.published") {
    const stringFields = ["daoId", "runId", "snapshotId", "stage", "schemaVersion", "sourceRevisionHash", "contentHash", "artifactPath"];
    const countFields = ["nodeCount", "edgeCount", "uncertaintyCount"];
    if (stringFields.some((field) => typeof input.payload[field] !== "string" || !input.payload[field])) return { status: 400, error: "Invalid graph publication payload" };
    if (countFields.some((field) => !Number.isSafeInteger(input.payload[field]) || input.payload[field] < 0)) return { status: 400, error: "Invalid graph publication counts" };
    if (input.scope.kind !== "run" || input.scope.id !== input.payload.runId) return { status: 400, error: "Graph publication scope does not match runId" };
  }
  return { status: 200, input };
}

async function recordInternalEvent({ store, worldRevisionId, input }) {
  const recordedAt = new Date().toISOString();
  const object = await store.putObject({
    bytes: `${JSON.stringify({ schemaVersion: "qwatch-internal-event-mirror-v1", ...input.payload }, null, 2)}\n`,
    mediaType: "application/json",
    provenance: { kind: "internal-event-mirror", correlationId: input.correlationId },
  });
  return await store.appendEvent({
    eventType: input.eventType,
    scope: input.scope,
    worldRevisionId,
    actor: { kind: "legacy-service", service: "dao-orchestrator" },
    correlationId: input.correlationId,
    causationId: input.causationId ?? null,
    payloadObjectId: object.objectId,
    occurredAt: input.occurredAt ?? recordedAt,
    recordedAt,
    provenance: { adapter: "qwatch.world-router.internal-events@1" },
  });
}

async function mirrorRequest({ store, worldRevisionId, correlationId, eventType, request, requestBytes, responseBytes, statusCode, startedAt }) {
  const url = new URL(request.url, "http://world-router.invalid");
  const payload = {
    schemaVersion: "qwatch-legacy-http-mirror-v1",
    method: request.method,
    pathname: url.pathname,
    queryKeys: [...url.searchParams.keys()].sort(),
    statusCode,
    request: { byteHash: sha256(requestBytes), size: requestBytes.length },
    response: { byteHash: sha256(responseBytes), size: responseBytes.length, references: returnedReferences(responseBytes) },
    startedAt,
    completedAt: new Date().toISOString(),
  };
  const object = await store.putObject({
    bytes: `${JSON.stringify(payload, null, 2)}\n`,
    mediaType: "application/json",
    provenance: { kind: "legacy-http-mirror", correlationId },
  });
  const scopeId = payload.response.references.daoId ?? payload.response.references.runId ?? null;
  const scope = scopeId ? { kind: payload.response.references.daoId ? "dao" : "run", id: scopeId } : { kind: "installation" };
  return await store.appendEvent({
    eventType,
    scope,
    worldRevisionId,
    actor: { kind: "legacy-http-client" },
    correlationId,
    payloadObjectId: object.objectId,
    occurredAt: payload.completedAt,
    recordedAt: payload.completedAt,
    provenance: { adapter: "qwatch.world-router@1" },
  });
}

export function createWorldRouter({ store, upstreamUrl, mirrorToken = null, onMirrorError = (error) => console.error(error), recordAgentRun = recordAgentRunUpdate, listAgentRuns = listRecoverableAgentRuns, listAgentActivity = listAgentRunActivity, toolGateway = null, fabricRecovery = null, fabricRunner = null, legacyWriteSeal = null }) {
  const upstream = new URL(upstreamUrl);
  let ready = false;
  let lastMirrorError = null;

  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/health/live") {
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    if (request.method === "GET" && request.url === "/health/ready") {
      try {
        const active = await store.getActiveWorld({ kind: "installation" });
        const upstreamHealth = await fetch(new URL("/health", upstream), { signal: AbortSignal.timeout(1_000) }).catch(() => null);
        const upstreamReady = upstreamHealth?.ok === true;
        const status = ready && active && lastMirrorError === null && upstreamReady ? 200 : 503;
        response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ ok: status === 200, worldRevisionId: active?.worldRevisionId ?? null, mirrorHealthy: lastMirrorError === null, agentBrokerReady: upstreamReady }));
      } catch (error) {
        lastMirrorError = error;
        onMirrorError(error);
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ ok: false, worldRevisionId: null, mirrorHealthy: false, agentBrokerReady: false }));
      }
      return;
    }

    if (request.method === "POST" && request.url === "/internal/core/events") {
      const requestBytes = await collectRequest(request).catch(() => null);
      if (!requestBytes) {
        response.writeHead(413, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Core event payload is too large" }));
        return;
      }
      const parsed = internalEventInput(requestBytes, mirrorToken, request.headers.authorization);
      if (parsed.status !== 200) {
        response.writeHead(parsed.status, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: parsed.error }));
        return;
      }
      try {
        const active = await store.getActiveWorld({ kind: "installation" });
        if (!active) throw new Error("No active installation World");
        const event = await recordInternalEvent({ store, worldRevisionId: active.worldRevisionId, input: parsed.input });
        lastMirrorError = null;
        response.writeHead(201, {
          "content-type": "application/json",
          "cache-control": "no-store",
          "x-qwatch-correlation-id": event.correlationId,
          "x-qwatch-world-revision-id": active.worldRevisionId,
        });
        response.end(JSON.stringify({ eventId: event.eventId, worldRevisionId: active.worldRevisionId }));
      } catch (error) {
        lastMirrorError = error;
        onMirrorError(error);
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Core event mirror unavailable" }));
      }
      return;
    }

    if (request.method === "POST" && request.url === "/internal/core/shadow-mutations") {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      try {
        const input = JSON.parse((await collectRequest(request)).toString("utf8"));
        legacyWriteSeal?.authorizeWrite({ actor: request.headers["x-qwatch-write-actor"] ?? "legacy-service", target: "compatibility-projection", operation: input.operation, sourceEventId: input.sourceEventId, sourceObjectId: input.sourceObjectId });
        const result = await publishShadowMutation(store, input);
        lastMirrorError = null;
        response.writeHead(201, { "content-type": "application/json", "cache-control": "no-store", "x-qwatch-correlation-id": input.correlationId });
        response.end(JSON.stringify(result));
      } catch (error) {
        if (/Shadow|mutationId|legacyId|_creationTime|endpoint secrets|World revision|sealed read-only/.test(error?.message ?? "")) {
          response.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
          response.end(JSON.stringify({ error: error.message }));
        } else {
          lastMirrorError = error;
          onMirrorError(error);
          response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
          response.end(JSON.stringify({ error: "Core shadow publication unavailable" }));
        }
      }
      return;
    }

    const internalUrl = new URL(request.url, "http://core.invalid");
    const runnerMatch = internalUrl.pathname.match(/^\/internal\/core\/runner(\/(?:tasks\/(?:intake|extraction|compile|facts)|capabilities\/(?:repository\/(?:search|read)|analysis\/slither)))$/);
    if (request.method === "POST" && internalUrl.pathname === "/internal/core/runner/deploy") {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (!fabricRunner) {
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Fabric repository runner unavailable" }));
        return;
      }
      try {
        const input = JSON.parse((await collectRequest(request)).toString("utf8"));
        const build = await fabricRunner.control("build", input);
        const deployment = await fabricRunner.control("reconcile", { image: "qwatch-fabric/repository-runner:v1" });
        const active = await store.getActiveWorld({ kind: "installation" });
        const evidence = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-repository-runner-deployment-v1", worldRevisionId: active?.worldRevisionId ?? null, build, deployment }, null, 2)}\n`, mediaType: "application/json", provenance: { kind: "repository-runner-deployment" } });
        await store.appendEvent({ eventType: "repository.runner.deployed", scope: { kind: "installation" }, worldRevisionId: active.worldRevisionId, actor: { kind: "kernel", id: "kernel.fabric-reconciler@1" }, correlationId: "qwatch.repository.runner-stack@1", payloadObjectId: evidence.objectId, occurredAt: new Date().toISOString(), recordedAt: new Date().toISOString(), provenance: { interface: "qwatch.fabric.gateway@1" } });
        response.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ build, deployment, evidenceObjectId: evidence.objectId, worldRevisionId: active.worldRevisionId }));
      } catch (error) {
        response.writeHead(/Invalid|Unsafe|exceeds|required|bounded/.test(error?.message ?? "") ? 400 : 502, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: error.message || "Fabric runner deployment failed" }));
      }
      return;
    }
    if (request.method === "POST" && runnerMatch) {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized Core runner request" }));
        return;
      }
      if (!fabricRunner) {
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Fabric repository runner unavailable" }));
        return;
      }
      try {
        const body = JSON.parse((await collectRequest(request)).toString("utf8") || "{}");
        const result = await fabricRunner.call(runnerMatch[1], body);
        const value = result.status >= 200 && result.status < 300 ? await publishRunnerArtifact(store, result.value, { runnerPath: runnerMatch[1] }) : result.value;
        response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify(value));
      } catch (error) {
        response.writeHead(/Invalid|match|path|JSON/.test(error?.message ?? "") ? 400 : 502, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: error.message || "Fabric runner operation failed" }));
      }
      return;
    }
    if (request.method === "GET" && internalUrl.pathname === "/internal/core/tools/catalog") {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (!toolGateway) {
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "World Tool Gateway unavailable" }));
        return;
      }
      try {
        const result = await toolGateway.catalog({ agentRunId: internalUrl.searchParams.get("agentRunId") });
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "x-qwatch-world-revision-id": result.worldRevisionId, "x-qwatch-tool-catalog-version": result.toolCatalogVersion });
        response.end(JSON.stringify({ capabilities: result.capabilities }));
      } catch (error) {
        response.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: error.message }));
      }
      return;
    }

    if (request.method === "POST" && internalUrl.pathname === "/internal/core/tools/call") {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (!toolGateway) {
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "World Tool Gateway unavailable" }));
        return;
      }
      try {
        const input = JSON.parse((await collectRequest(request)).toString("utf8"));
        const result = await toolGateway.call({ agentRunId: input.agentRunId ?? null, name: input.name, arguments: input.arguments ?? {} });
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify(result));
      } catch (error) {
        const status = /required|not found|not exposed|mismatch|must be|not allowed|minimum|maximum|maxItems|running AgentRun|Invalid/.test(error?.message ?? "") ? 400 : 502;
        response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: error.message || "World tool call failed" }));
      }
      return;
    }

    const fabricDeploymentMatch = internalUrl.pathname.match(/^\/internal\/core\/fabric\/deployments\/([^/]+)$/);
    const fabricActionMatch = internalUrl.pathname.match(/^\/internal\/core\/fabric\/deployments\/([^/]+)\/(capture|reconstruct)$/);
    if ((request.method === "POST" && internalUrl.pathname === "/internal/core/fabric/deployments") || (request.method === "GET" && fabricDeploymentMatch) || (request.method === "POST" && fabricActionMatch)) {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (!fabricRecovery) {
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Fabric recovery registry unavailable" }));
        return;
      }
      try {
        let result;
        if (internalUrl.pathname === "/internal/core/fabric/deployments") result = await fabricRecovery.declare(JSON.parse((await collectRequest(request)).toString("utf8")));
        else if (fabricActionMatch?.[2] === "capture") result = await fabricRecovery.capture(decodeURIComponent(fabricActionMatch[1]));
        else if (fabricActionMatch?.[2] === "reconstruct") result = await fabricRecovery.reconstruct(decodeURIComponent(fabricActionMatch[1]));
        else result = await fabricRecovery.inspect(decodeURIComponent(fabricDeploymentMatch[1]));
        response.writeHead(request.method === "POST" ? 201 : 200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify(result));
      } catch (error) {
        const status = /required|Invalid|not allowed|Unknown|Conflicting|missing|unsnapshotted|bounded/.test(error?.message ?? "") ? 400 : 502;
        response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: error.message || "Fabric recovery operation failed" }));
      }
      return;
    }

    if (request.method === "GET" && internalUrl.pathname === "/internal/core/agent-runs") {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      try {
        const runs = await listAgentRuns(store);
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ runs }));
      } catch (error) {
        lastMirrorError = error;
        onMirrorError(error);
        response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Core AgentRun recovery unavailable" }));
      }
      return;
    }

    if (request.method === "GET" && internalUrl.pathname === "/internal/core/agent-runs/activity") {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      try {
        const runId = internalUrl.searchParams.get("runId");
        const limit = Number(internalUrl.searchParams.get("limit") ?? 100);
        const agents = await listAgentActivity(store, { runId, limit });
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ agents }));
      } catch (error) {
        const status = /Invalid AgentRun/.test(error?.message ?? "") ? 400 : 503;
        response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: status === 400 ? error.message : "Core AgentRun activity unavailable" }));
      }
      return;
    }

    if (request.method === "POST" && request.url === "/internal/core/agent-runs") {
      if (!mirrorToken || !constantTimeEqual(request.headers.authorization, `Bearer ${mirrorToken}`)) {
        response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      try {
        const bytes = await collectRequest(request);
        let input;
        try {
          input = JSON.parse(bytes.toString("utf8"));
        } catch {
          response.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
          response.end(JSON.stringify({ error: "Invalid AgentRun JSON" }));
          return;
        }
        const result = await recordAgentRun(store, input);
        lastMirrorError = null;
        response.writeHead(201, { "content-type": "application/json", "cache-control": "no-store", "x-qwatch-correlation-id": input.correlationId ?? input.agentRunId, "x-qwatch-world-revision-id": result.worldRevisionId });
        response.end(JSON.stringify(result));
      } catch (error) {
        if (/AgentRun|agent run|Unknown AgentRun|Conflicting/.test(error?.message ?? "")) {
          response.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
          response.end(JSON.stringify({ error: error.message }));
        } else {
          lastMirrorError = error;
          onMirrorError(error);
          response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
          response.end(JSON.stringify({ error: "Core AgentRun persistence unavailable" }));
        }
      }
      return;
    }

    const startedAt = new Date().toISOString();
    const correlationId = request.headers["x-qwatch-correlation-id"] || randomUUID();
    let requestBytes;
    try {
      requestBytes = await collectRequest(request);
      const active = await store.getActiveWorld({ kind: "installation" });
      if (!active) throw new Error("No active installation World");
      const pathname = new URL(request.url, upstream).pathname;
      const eventType = routeEvent(request.method, pathname);
      const compatibilityRoute = isCompatibilityRoute(request.method, pathname);
      const headers = copyHeaders(request.headers, {
        host: upstream.host,
        "content-length": String(requestBytes.length),
        "x-qwatch-correlation-id": correlationId,
        "x-qwatch-world-revision-id": active.worldRevisionId,
      });
      const upstreamResponse = await new Promise((resolve, reject) => {
        const requestFactory = upstream.protocol === "https:" ? httpsRequest : httpRequest;
        const proxy = requestFactory(new URL(request.url, upstream), { method: request.method, headers }, resolve);
        proxy.on("error", reject);
        proxy.end(requestBytes);
      });
      const responseChunks = [];
      let responseSize = 0;
      response.writeHead(upstreamResponse.statusCode, copyHeaders(upstreamResponse.headers, {
        "x-qwatch-correlation-id": correlationId,
        "x-qwatch-world-revision-id": active.worldRevisionId,
        ...(compatibilityRoute ? { "x-qwatch-compatibility-contract": "section-20" } : {}),
      }));
      for await (const chunk of upstreamResponse) {
        responseSize += chunk.length;
        if (eventType && responseSize <= MAX_MIRROR_BODY_BYTES) responseChunks.push(chunk);
        response.write(chunk);
      }
      if (eventType && responseSize <= MAX_MIRROR_BODY_BYTES) {
        try {
          await mirrorRequest({ store, worldRevisionId: active.worldRevisionId, correlationId, eventType, request, requestBytes, responseBytes: Buffer.concat(responseChunks), statusCode: upstreamResponse.statusCode, startedAt });
          lastMirrorError = null;
        } catch (error) {
          lastMirrorError = error;
          onMirrorError(error);
        }
      }
      response.end();
    } catch (error) {
      if (response.headersSent) response.destroy(error);
      else {
        response.writeHead(502, { "content-type": "application/json", "cache-control": "no-store", "x-qwatch-correlation-id": correlationId });
        response.end(JSON.stringify({ error: "World Router upstream unavailable" }));
      }
      onMirrorError(error);
    }
  });

  return {
    server,
    markReady() { ready = true; },
    state() { return { ready, lastMirrorError }; },
  };
}

export { routeEvent };
