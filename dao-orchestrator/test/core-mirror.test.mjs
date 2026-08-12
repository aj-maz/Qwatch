import assert from "node:assert/strict";
import { test } from "node:test";

import { postCoreMirrorEvent, postCoreShadowDocument } from "../src/core-mirror.mjs";

test("does not contact a mirror when it is not configured", async () => {
  let called = false;
  const result = await postCoreMirrorEvent({
    event: {},
    fetchImpl: async () => { called = true; },
  });
  assert.deepEqual(result, { mirrored: false, reason: "not_configured" });
  assert.equal(called, false);
});

test("posts an authenticated structured Core event", async () => {
  const event = { eventType: "graph.snapshot.published", correlationId: "graph:run-1:snapshot-1" };
  const result = await postCoreMirrorEvent({
    url: "http://world-router:4400/internal/core/events",
    token: "mirror-secret",
    event,
    fetchImpl: async (url, init) => {
      assert.equal(url, "http://world-router:4400/internal/core/events");
      assert.equal(init.headers.authorization, "Bearer mirror-secret");
      assert(init.signal instanceof AbortSignal);
      assert.deepEqual(JSON.parse(init.body), event);
      return new Response(JSON.stringify({ eventId: "event-1", worldRevisionId: "world-1" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    },
  });
  assert.deepEqual(result, { mirrored: true, eventId: "event-1", worldRevisionId: "world-1" });
});

test("surfaces mirror rejection to the caller", async () => {
  await assert.rejects(
    postCoreMirrorEvent({
      url: "http://world-router/internal/core/events",
      token: "token",
      event: {},
      fetchImpl: async () => new Response(null, { status: 503 }),
    }),
    /HTTP 503/,
  );
});

test("publishes exact background-worker shadow documents", async () => {
  const document = { _id: "run-1", _creationTime: 10, status: "running" };
  let body;
  const result = await postCoreShadowDocument({
    url: "http://router/internal/core/shadow-mutations", token: "token", table: "daoRuns", document,
    mutationKey: "run-update:20", correlationId: "run:run-1",
    fetchImpl: async (_url, init) => { body = JSON.parse(init.body); return new Response("{}", { status: 201, headers: { "content-type": "application/json" } }); },
  });
  assert.equal(result.published, true);
  assert.equal(body.mutationId, "run-update:20:daoRuns:run-1");
  assert.deepEqual(body.document, document);
});
