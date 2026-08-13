import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { bootstrapLegacyWorld, LEGACY_SERVICES, LEGACY_WORLD_ID } from "../src/bootstrap-legacy-world.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { createWorldRouter, routeEvent } from "../src/world-router.mjs";

const cleanups = [];

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function coreStore() {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-world-router-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  return await FilePreservationStore.open(root);
}

after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

test("bootstraps the coarse wrapped Legacy World idempotently", async () => {
  const store = await coreStore();
  const first = await bootstrapLegacyWorld(store);
  assert.equal(first.world.worldRevisionId, LEGACY_WORLD_ID);
  assert.equal(first.created, true);
  assert.equal(first.activated, true);
  assert.equal(Object.keys(first.world.capabilityBindings).length, LEGACY_SERVICES.length);
  const second = await bootstrapLegacyWorld(store);
  assert.equal(second.created, false);
  assert.equal(second.activated, false);
  assert.equal(store.listEvents({ correlationId: "bootstrap-legacy-world" }).length, 2);
});

test("classifies the required legacy lineage fixture families", () => {
  assert.equal(routeEvent("POST", "/chat"), "conversation.message.received");
  assert.equal(routeEvent("POST", "/daos/dao-fixture/runs"), "dao.analysis.requested");
  assert.equal(routeEvent("POST", "/graph/ask"), "graph.question.received");
  assert.equal(routeEvent("POST", "/dashboards/generate"), "dashboard.generate.requested");
  assert.equal(routeEvent("POST", "/feedback"), "admin.feedback.received");
  assert.equal(routeEvent("GET", "/health"), null);
});

test("forwards compatibility bytes and mirrors only credential-free metadata", async () => {
  const secret = "https://rpc.example.invalid/private-api-key";
  const upstreamBody = '{"daoId":"dao-fixture","runId":"run-fixture"}\n';
  const upstream = createServer(async (request, response) => {
    for await (const _chunk of request) { /* consume */ }
    response.writeHead(202, { "content-type": "application/json; charset=utf-8", "x-upstream": "legacy" });
    response.end(upstreamBody);
  });
  const upstreamUrl = await listen(upstream);
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const router = createWorldRouter({ store, upstreamUrl });
  router.markReady();
  const routerUrl = await listen(router.server);

  const response = await fetch(`${routerUrl}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-qwatch-correlation-id": "correlation-fixture" },
    body: JSON.stringify({ message: `Use ${secret}` }),
  });
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("x-upstream"), "legacy");
  assert.equal(await response.text(), upstreamBody);
  assert.equal(response.headers.get("x-qwatch-world-revision-id"), LEGACY_WORLD_ID);

  const [event] = store.listEvents({ correlationId: "correlation-fixture" });
  assert.equal(event.eventType, "conversation.message.received");
  assert.equal(event.worldRevisionId, LEGACY_WORLD_ID);
  const payload = (await store.getObject(event.payloadObjectId)).bytes.toString("utf8");
  assert(!payload.includes(secret));
  assert(!payload.includes("private-api-key"));
  assert.match(payload, /"request"/);
  assert.match(payload, /"runId": "run-fixture"/);
});

test("preserves NDJSON response framing and exposes separate readiness", async () => {
  const body = '{"type":"accepted"}\n{"type":"complete"}\n';
  const upstream = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/x-ndjson" });
    response.write('{"type":"accepted"}\n');
    response.end('{"type":"complete"}\n');
  });
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const router = createWorldRouter({ store, upstreamUrl: await listen(upstream) });
  const routerUrl = await listen(router.server);
  assert.equal((await fetch(`${routerUrl}/health/live`)).status, 200);
  assert.equal((await fetch(`${routerUrl}/health/ready`)).status, 503);
  router.markReady();
  assert.equal((await fetch(`${routerUrl}/health/ready`)).status, 200);
  const response = await fetch(`${routerUrl}/unclassified-stream`, { method: "POST", body: "{}" });
  assert.equal(await response.text(), body);
});

test("authenticates and records asynchronous graph publication lineage", async () => {
  const upstream = createServer((_request, response) => response.end("unused"));
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const router = createWorldRouter({
    store,
    upstreamUrl: await listen(upstream),
    mirrorToken: "core-mirror-fixture",
  });
  router.markReady();
  const routerUrl = await listen(router.server);
  const event = {
    eventType: "graph.snapshot.published",
    scope: { kind: "run", id: "run-fixture" },
    correlationId: "graph:run-fixture:snapshot-fixture",
    payload: {
      daoId: "dao-fixture",
      runId: "run-fixture",
      snapshotId: "snapshot-fixture",
      stage: "enriched",
      schemaVersion: "qwatch-knowledge-graph-v1",
      sourceRevisionHash: "source-fixture",
      contentHash: "content-fixture",
      artifactPath: "runs/run-fixture/knowledge-graph.json",
      nodeCount: 3,
      edgeCount: 2,
      uncertaintyCount: 1,
    },
  };

  const unauthorized = await fetch(`${routerUrl}/internal/core/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  assert.equal(unauthorized.status, 401);

  const response = await fetch(`${routerUrl}/internal/core/events`, {
    method: "POST",
    headers: { authorization: "Bearer core-mirror-fixture", "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("x-qwatch-world-revision-id"), LEGACY_WORLD_ID);

  const [stored] = store.listEvents({ correlationId: event.correlationId });
  assert.equal(stored.eventType, "graph.snapshot.published");
  assert.deepEqual(stored.scope, { kind: "run", id: "run-fixture" });
  const payload = JSON.parse((await store.getObject(stored.payloadObjectId)).bytes.toString("utf8"));
  assert.equal(payload.snapshotId, "snapshot-fixture");
  assert.equal(payload.nodeCount, 3);

  const unexpected = await fetch(`${routerUrl}/internal/core/events`, {
    method: "POST",
    headers: { authorization: "Bearer core-mirror-fixture", "content-type": "application/json" },
    body: JSON.stringify({ ...event, payload: { ...event.payload, rpcUrl: "https://rpc.invalid/private-key" } }),
  });
  assert.equal(unexpected.status, 400);

  const invalidCounts = await fetch(`${routerUrl}/internal/core/events`, {
    method: "POST",
    headers: { authorization: "Bearer core-mirror-fixture", "content-type": "application/json" },
    body: JSON.stringify({ ...event, payload: { ...event.payload, nodeCount: -1 } }),
  });
  assert.equal(invalidCounts.status, 400);
});

test("publishes authenticated journal-first shadow mutations", async () => {
  const upstream = createServer((_request, response) => response.end("unused"));
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const published = [];
  let projected = null;
  store.pool = {
    async query(sql, params) {
      if (sql.includes("FROM qwatch_core.shadow_mutations")) return { rowCount: 0, rows: [] };
      if (sql.includes("INSERT INTO qwatch_core.shadow_mutations")) { published.push(params); return { rowCount: 1, rows: [{ shadow_sequence: 1 }] }; }
      if (sql.includes("INSERT INTO qwatch_core.shadow_projection_records")) { projected = { document: JSON.parse(params[2]), document_hash: params[3] }; return { rowCount: 1, rows: [] }; }
      if (sql.includes("SELECT document,document_hash FROM qwatch_core.shadow_projection_records")) return { rowCount: projected ? 1 : 0, rows: projected ? [projected] : [] };
      if (sql.includes("INSERT INTO qwatch_core.projection_comparisons")) return { rowCount: 1, rows: [] };
      if (sql.includes("FROM qwatch_core.events")) return { rowCount: 0, rows: [] };
      throw new Error(`Unexpected fake query: ${sql}`);
    },
  };
  const router = createWorldRouter({ store, upstreamUrl: await listen(upstream), mirrorToken: "shadow-token" });
  router.markReady();
  const routerUrl = await listen(router.server);
  const mutation = { mutationId: "message-fixture-create", table: "messages", legacyId: "message-fixture", operation: "upsert", document: { _id: "message-fixture", _creationTime: 100, role: "user", body: "fixture" }, correlationId: "shadow-fixture", occurredAt: "2026-08-12T12:00:00.000Z" };
  assert.equal((await fetch(`${routerUrl}/internal/core/shadow-mutations`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mutation) })).status, 401);
  const response = await fetch(`${routerUrl}/internal/core/shadow-mutations`, { method: "POST", headers: { authorization: "Bearer shadow-token", "content-type": "application/json" }, body: JSON.stringify(mutation) });
  assert.equal(response.status, 201);
  assert.equal(published.length, 1);
  assert.equal(published[0][2], "messages");
  const event = store.listEvents({ correlationId: "shadow-fixture" })[0];
  assert.equal(event.eventType, "legacy.messages.upserted");
});

test("sealed runtime rejects application shadow writes before projection mutation", async () => {
  const upstream = createServer((_request, response) => response.end("unused")); const store = await coreStore(); await bootstrapLegacyWorld(store); const legacyWriteSeal = { authorizeWrite() { throw new Error("Legacy runtime is sealed read-only; only event-backed compatibility projection writes are allowed"); } }; const router = createWorldRouter({ store, upstreamUrl: await listen(upstream), mirrorToken: "seal-token", legacyWriteSeal }); const routerUrl = await listen(router.server); const response = await fetch(`${routerUrl}/internal/core/shadow-mutations`, { method: "POST", headers: { authorization: "Bearer seal-token", "content-type": "application/json" }, body: JSON.stringify({ operation: "upsert" }) }); assert.equal(response.status, 400); assert.match((await response.json()).error, /sealed read-only/);
});

test("authenticates AgentRun lifecycle persistence through the Core boundary", async () => {
  const upstream = createServer((_request, response) => response.end("unused"));
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const updates = [];
  const router = createWorldRouter({
    store,
    upstreamUrl: await listen(upstream),
    mirrorToken: "agent-run-token",
    recordAgentRun: async (_store, update) => {
      updates.push(update);
      return { agentRunId: update.agentRunId, status: update.action === "start" ? "running" : update.status, worldRevisionId: LEGACY_WORLD_ID };
    },
    listAgentRuns: async () => [{ agentRunId: "agent-run-recovered", recoveryStatus: "waiting_recovery" }],
    listAgentActivity: async (_store, options) => [{ agentRunId: "agent-run-active", ...options }],
  });
  router.markReady();
  const routerUrl = await listen(router.server);
  const update = { action: "start", agentRunId: "agent-run-fixture", correlationId: "agent-correlation" };
  assert.equal((await fetch(`${routerUrl}/internal/core/agent-runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(update) })).status, 401);
  const response = await fetch(`${routerUrl}/internal/core/agent-runs`, { method: "POST", headers: { authorization: "Bearer agent-run-token", "content-type": "application/json" }, body: JSON.stringify(update) });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("x-qwatch-world-revision-id"), LEGACY_WORLD_ID);
  assert.deepEqual(updates, [update]);
  assert.equal((await fetch(`${routerUrl}/internal/core/agent-runs`)).status, 401);
  const recovered = await fetch(`${routerUrl}/internal/core/agent-runs`, { headers: { authorization: "Bearer agent-run-token" } });
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { runs: [{ agentRunId: "agent-run-recovered", recoveryStatus: "waiting_recovery" }] });
  assert.equal((await fetch(`${routerUrl}/internal/core/agent-runs/activity?runId=run-fixture`)).status, 401);
  const activity = await fetch(`${routerUrl}/internal/core/agent-runs/activity?runId=run-fixture&limit=12`, { headers: { authorization: "Bearer agent-run-token" } });
  assert.equal(activity.status, 200);
  assert.deepEqual(await activity.json(), { agents: [{ agentRunId: "agent-run-active", runId: "run-fixture", limit: 12 }] });
});

test("authenticates World-pinned tool catalogs and compatibility calls", async () => {
  const upstream = createServer((_request, response) => response.end("unused"));
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const calls = [];
  const toolGateway = {
    async catalog({ agentRunId }) {
      calls.push({ kind: "catalog", agentRunId });
      return { worldRevisionId: LEGACY_WORLD_ID, toolCatalogVersion: "qwatch.tool-catalog.current-investigator@1", capabilities: [{ name: "run_get_context", inputSchema: { type: "object" } }] };
    },
    async call(input) {
      calls.push({ kind: "call", ...input });
      return { toolRunId: "tool-run-fixture", capability: input.name, status: "completed", startedAt: 1, completedAt: 2, result: { ok: true } };
    },
  };
  const router = createWorldRouter({ store, upstreamUrl: await listen(upstream), mirrorToken: "tool-token", toolGateway });
  router.markReady();
  const routerUrl = await listen(router.server);
  assert.equal((await fetch(`${routerUrl}/internal/core/tools/catalog`)).status, 401);
  const catalog = await fetch(`${routerUrl}/internal/core/tools/catalog?agentRunId=agent-run-fixture`, { headers: { authorization: "Bearer tool-token" } });
  assert.equal(catalog.status, 200);
  assert.equal(catalog.headers.get("x-qwatch-tool-catalog-version"), "qwatch.tool-catalog.current-investigator@1");
  assert.equal((await catalog.json()).capabilities[0].name, "run_get_context");
  const invocation = await fetch(`${routerUrl}/internal/core/tools/call`, { method: "POST", headers: { authorization: "Bearer tool-token", "content-type": "application/json" }, body: JSON.stringify({ agentRunId: "agent-run-fixture", name: "run_get_context", arguments: { runId: "run-fixture" } }) });
  assert.equal(invocation.status, 200);
  assert.deepEqual(await invocation.json(), { toolRunId: "tool-run-fixture", capability: "run_get_context", status: "completed", startedAt: 1, completedAt: 2, result: { ok: true } });
  assert.deepEqual(calls, [{ kind: "catalog", agentRunId: "agent-run-fixture" }, { kind: "call", agentRunId: "agent-run-fixture", name: "run_get_context", arguments: { runId: "run-fixture" } }]);
});

test("authenticates protected Fabric declaration, capture, inspection, and reconstruction", async () => {
  const upstream = createServer((_request, response) => response.end("unused"));
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const calls = [];
  const fabricRecovery = {
    async declare(manifest) { calls.push(["declare", manifest.deploymentId]); return { deployment: { deploymentId: manifest.deploymentId } }; },
    async capture(id) { calls.push(["capture", id]); return { deploymentId: id, snapshots: [] }; },
    async inspect(id) { calls.push(["inspect", id]); return { deployment: { deploymentId: id }, images: [], volumes: [], snapshots: [] }; },
    async reconstruct(id) { calls.push(["reconstruct", id]); return { deploymentId: id, restoredImages: 1, restoredVolumes: 1 }; },
  };
  const router = createWorldRouter({ store, upstreamUrl: await listen(upstream), mirrorToken: "fabric-token", fabricRecovery });
  const routerUrl = await listen(router.server);
  assert.equal((await fetch(`${routerUrl}/internal/core/fabric/deployments/recovery.fixture`)).status, 401);
  const declared = await fetch(`${routerUrl}/internal/core/fabric/deployments`, { method: "POST", headers: { authorization: "Bearer fabric-token", "content-type": "application/json" }, body: JSON.stringify({ deploymentId: "recovery.fixture" }) });
  assert.equal(declared.status, 201);
  assert.equal((await declared.json()).deployment.deploymentId, "recovery.fixture");
  assert.equal((await fetch(`${routerUrl}/internal/core/fabric/deployments/recovery.fixture/capture`, { method: "POST", headers: { authorization: "Bearer fabric-token" } })).status, 201);
  assert.equal((await fetch(`${routerUrl}/internal/core/fabric/deployments/recovery.fixture`, { headers: { authorization: "Bearer fabric-token" } })).status, 200);
  const reconstructed = await fetch(`${routerUrl}/internal/core/fabric/deployments/recovery.fixture/reconstruct`, { method: "POST", headers: { authorization: "Bearer fabric-token" } });
  assert.deepEqual(await reconstructed.json(), { deploymentId: "recovery.fixture", restoredImages: 1, restoredVolumes: 1 });
  assert.deepEqual(calls, [["declare", "recovery.fixture"], ["capture", "recovery.fixture"], ["inspect", "recovery.fixture"], ["reconstruct", "recovery.fixture"]]);
});

test("proxies the authenticated Fabric runner and publishes verified artifact bytes", async () => {
  const upstream = createServer((_request, response) => response.end("unused"));
  const store = await coreStore();
  await bootstrapLegacyWorld(store);
  const profile = { schemaVersion: "repo-profile-v2", inventory: { repositoryCount: 1 } };
  const bytes = Buffer.from(`${JSON.stringify(profile, null, 2)}\n`);
  const calls = [];
  const fabricRunner = {
    async call(pathname, body) {
      calls.push([pathname, body]);
      return { status: 200, value: { profile, artifact: { relativePath: "runs/run-0001/artifacts/intake/repo-profile.json", contentHash: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, mimeType: "application/json" } } };
    },
  };
  const router = createWorldRouter({ store, upstreamUrl: await listen(upstream), mirrorToken: "core-token", fabricRunner });
  const routerUrl = await listen(router.server);
  assert.equal((await fetch(`${routerUrl}/internal/core/runner/tasks/intake`, { method: "POST", body: "{}" })).status, 401);
  const response = await fetch(`${routerUrl}/internal/core/runner/tasks/intake`, { method: "POST", headers: { authorization: "Bearer core-token", "content-type": "application/json" }, body: JSON.stringify({ runId: "run-0001" }) });
  assert.equal(response.status, 200);
  const value = await response.json();
  assert.equal(value.artifact.objectId, `sha256:${value.artifact.contentHash}`);
  assert.deepEqual((await store.getObject(value.artifact.objectId)).bytes, bytes);
  assert.deepEqual(calls, [["/tasks/intake", { runId: "run-0001" }]]);
});
