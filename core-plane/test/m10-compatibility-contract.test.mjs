import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { HTTP_COMPATIBILITY_ROUTES, REACTIVE_READ_CONTRACTS, isCompatibilityRoute, validateReactiveResult } from "../src/compatibility-contract.mjs";
import { bootstrapLegacyWorld, LEGACY_WORLD_ID } from "../src/bootstrap-legacy-world.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";
import { ReactiveProjectionBridge } from "../src/reactive-projection-bridge.mjs";
import { createWorldRouter } from "../src/world-router.mjs";

const concrete = (route) => route.path.replace("{daoId}", "dao-%E2%9C%93").replace("{runId}", "run-%E2%9C%93").replace("{id}", "record-%E2%9C%93");
const listen = async (server) => { await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); }); return `http://127.0.0.1:${server.address().port}`; };
const close = async (server) => await new Promise((resolve) => server.close(resolve));

test("enumerates and recognizes the exhaustive Section 20 HTTP contract", () => {
  assert.equal(HTTP_COMPATIBILITY_ROUTES.length, 25);
  assert.equal(new Set(HTTP_COMPATIBILITY_ROUTES.map(({ method, path }) => `${method} ${path}`)).size, 25);
  for (const route of HTTP_COMPATIBILITY_ROUTES) assert.equal(isCompatibilityRoute(route.method, decodeURI(concrete(route))), true, `${route.method} ${route.path}`);
  assert.equal(isCompatibilityRoute("DELETE", "/daos/dao"), false);
  assert.equal(isCompatibilityRoute("POST", "/bootstrap/runs/run/retry/extra"), false);
});

test("World Router preserves every Section 20 method, path, query, body, status, headers, and response bytes", async () => {
  const seen = [];
  const responseBytes = Buffer.from([0, 255, 10, 123, 125, 10]);
  const upstream = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    seen.push({ method: request.method, url: request.url, body: Buffer.concat(chunks), marker: request.headers["x-contract-marker"], world: request.headers["x-qwatch-world-revision-id"] });
    response.writeHead(207, { "content-type": "application/octet-stream", "x-contract-response": "preserved" }); response.end(responseBytes);
  });
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-m10-http-")); const store = await FilePreservationStore.open(root);
  const upstreamUrl = await listen(upstream); await bootstrapLegacyWorld(store); const router = createWorldRouter({ store, upstreamUrl }); router.markReady(); const routerUrl = await listen(router.server);
  try {
    for (let index = 0; index < HTTP_COMPATIBILITY_ROUTES.length; index += 1) {
      const route = HTTP_COMPATIBILITY_ROUTES[index]; const pathname = concrete(route); const query = `?unicode=%E2%9C%93&repeat=1&repeat=2`; const body = Buffer.from([index, 0, 10, 255]);
      const response = await fetch(`${routerUrl}${pathname}${query}`, { method: route.method, headers: { "x-contract-marker": `route-${index}`, "x-qwatch-correlation-id": `m10-route-${index}` }, ...(route.method === "POST" ? { body } : {}) });
      assert.equal(response.status, 207); assert.equal(response.headers.get("x-contract-response"), "preserved"); assert.equal(response.headers.get("x-qwatch-world-revision-id"), LEGACY_WORLD_ID); assert.equal(response.headers.get("x-qwatch-compatibility-contract"), "section-20"); assert.deepEqual(Buffer.from(await response.arrayBuffer()), responseBytes);
    }
    assert.equal(seen.length, 25);
    for (let index = 0; index < seen.length; index += 1) { const route = HTTP_COMPATIBILITY_ROUTES[index]; assert.equal(seen[index].method, route.method); assert.equal(seen[index].url, `${concrete(route)}?unicode=%E2%9C%93&repeat=1&repeat=2`); assert.equal(seen[index].marker, `route-${index}`); assert.equal(seen[index].world, LEGACY_WORLD_ID); assert.deepEqual(seen[index].body, route.method === "POST" ? Buffer.from([index, 0, 10, 255]) : Buffer.alloc(0)); }
  } finally { await close(router.server); await close(upstream); await rm(root, { recursive: true, force: true }); }
});

const fixtures = Object.freeze({
  "daoRuns.listDaos": [{ _id: "dao-1", sourceCount: 1, latestRun: null, activeGraphSnapshot: null }],
  "daoRuns.getDao": { dao: { _id: "dao-1" }, sources: [], runs: [], activeGraphSnapshot: null },
  "daoRuns.get": { run: { _id: "run-1" }, dao: { _id: "dao-1" }, phases: [], events: [], artifacts: [], manifest: null, sources: [{ kind: "github", primary: true }] },
  "conversations.list": [{ _id: "conversation-1", createdAt: 2 }],
  "messages.list": [{ _id: "message-1", createdAt: 1 }],
  "knowledgeGraph.getSummaryForDao": { snapshot: { _id: "snapshot-1" }, kindCounts: {}, relationCounts: {}, openUncertainties: [], highConfidenceAgentConcepts: [] },
  "knowledgeGraph.exploreDao": { nodes: [], edges: [], uncertainties: [], totals: { nodes: 0, edges: 0 }, truncated: false },
  "knowledgeGraph.listJobs": [{ _id: "job-1", _creationTime: 1 }],
  "dashboards.getForRun": { dashboard: { _id: "dashboard-1" }, blocks: [], feedback: [], openRequests: [], proposals: [], activeLearnings: [], observedBlocks: [] },
});

test("native-event projection bridge rebuilds and pushes all nine existing read shapes", async () => {
  assert.deepEqual(Object.keys(REACTIVE_READ_CONTRACTS), Object.keys(fixtures));
  const projectors = Object.fromEntries(Object.keys(fixtures).map((name) => [name, ({ event }) => event?.payload?.[name] ?? fixtures[name]]));
  const bridge = new ReactiveProjectionBridge(projectors); const notifications = [];
  for (const name of Object.keys(fixtures)) { bridge.rebuild({ name, args: { scope: "fixture" }, events: [], sequence: 40 }); assert.deepEqual(bridge.read(name, { scope: "fixture" }), fixtures[name]); bridge.subscribe(name, { scope: "fixture" }, (value, meta) => notifications.push({ name, value, meta })); }
  await new Promise((resolve) => setImmediate(resolve)); assert.equal(notifications.length, 9); assert(notifications.every(({ meta }) => meta.rebuilt && meta.sequence === 40)); notifications.length = 0;
  const changedMessages = [{ _id: "message-2", createdAt: 2 }]; bridge.apply({ sequence: 41, eventType: "conversation.message.recorded", payload: { "messages.list": changedMessages } }); await new Promise((resolve) => setImmediate(resolve));
  assert.equal(bridge.watermark, 41); assert.deepEqual(bridge.read("messages.list", { scope: "fixture" }), changedMessages); assert.equal(notifications.length, 1); assert.equal(notifications[0].name, "messages.list"); assert.equal(notifications[0].meta.rebuilt, false);
  assert.throws(() => bridge.apply({ sequence: 43, payload: {} }), /must be 42/);
  assert.throws(() => bridge.apply({ sequence: 42, payload: { "messages.list": { invalid: true } } }), /must return an array/); assert.equal(bridge.watermark, 41); assert.deepEqual(bridge.read("messages.list", { scope: "fixture" }), changedMessages);
  assert.throws(() => validateReactiveResult("conversations.list", Array.from({ length: 51 }, () => ({}))), /exceeds 50/);
  assert.throws(() => validateReactiveResult("daoRuns.get", { run: {} }), /missing dao/);
});
