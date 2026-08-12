import assert from "node:assert/strict";
import { test } from "node:test";

import { compareLegacyProjections, rebuildShadowProjection } from "../core-plane/src/shadow-projection.mjs";
import { legacyExportFixture } from "./fixtures/legacy-export-fixture.mjs";

function fixture() { return legacyExportFixture({ artifactHash: "a".repeat(64), artifactSize: 42 }).tables; }

test("rebuilds exact Convex-shaped records from journal mutations", () => {
  const initial = fixture();
  const updated = { ...initial.daoRuns[0], status: "failed", error: "shadow fixture", updatedAt: 1000 };
  const inserted = { _id: "message-shadow", _creationTime: 1001, conversationId: "conversation_alpha", daoId: "dao_alpha", role: "assistant", body: "Shadow response" };
  const mutations = [
    { mutationId: "fixture-update", table: "daoRuns", legacyId: updated._id, operation: "upsert", document: updated, correlationId: "fixture-correlation", occurredAt: "2026-08-12T12:00:00.000Z" },
    { mutationId: "fixture-insert", table: "messages", legacyId: inserted._id, operation: "upsert", document: inserted, correlationId: "fixture-correlation", occurredAt: "2026-08-12T12:00:01.000Z" },
    { mutationId: "fixture-delete", table: "runEvents", legacyId: "event_completed", operation: "delete", correlationId: "fixture-correlation", occurredAt: "2026-08-12T12:00:02.000Z" },
  ];
  const expected = structuredClone(initial);
  expected.daoRuns[0] = updated;
  expected.messages.push(inserted);
  expected.runEvents = [];
  const rebuilt = rebuildShadowProjection(initial, mutations);
  assert.deepEqual(rebuilt, expected);
  assert.deepEqual(compareLegacyProjections(expected, rebuilt), {
    match: true,
    expectedHash: compareLegacyProjections(expected, rebuilt).expectedHash,
    actualHash: compareLegacyProjections(expected, rebuilt).expectedHash,
    differences: [],
  });
});

test("reports missing, unexpected, ordering, and shape differences", () => {
  const expected = fixture();
  const actual = structuredClone(expected);
  actual.daoRuns[0].status = "failed";
  actual.daoRuns.reverse();
  actual.messages = [];
  actual.daos.push({ _id: "dao-extra", _creationTime: 999, name: "Unexpected" });
  const comparison = compareLegacyProjections(expected, actual);
  assert.equal(comparison.match, false);
  assert(comparison.differences.some((difference) => difference.kind === "shape_or_value" && difference.table === "daoRuns"));
  assert(comparison.differences.some((difference) => difference.kind === "ordering" && difference.table === "daoRuns"));
  assert(comparison.differences.some((difference) => difference.kind === "missing" && difference.table === "messages"));
  assert(comparison.differences.some((difference) => difference.kind === "unexpected" && difference.table === "daos"));
});

test("retains imported source order instead of silently re-sorting records", () => {
  const initial = fixture();
  initial.daoRuns.reverse();
  const rebuilt = rebuildShadowProjection(initial, []);
  assert.deepEqual(rebuilt.daoRuns.map((run) => run._id), initial.daoRuns.map((run) => run._id));
});

test("rejects invalid or secret-bearing journal mutations", () => {
  const initial = fixture();
  assert.throws(() => rebuildShadowProjection(initial, [{ mutationId: "bad-id", table: "messages", legacyId: "other", operation: "upsert", document: initial.messages[0], correlationId: "fixture" }]), /does not match/);
  assert.throws(() => rebuildShadowProjection(initial, [{ mutationId: "bad-secret", table: "rpcProviders", legacyId: "provider-secret", operation: "upsert", document: { _id: "provider-secret", _creationTime: 1, endpoint: "https:\/\/private.invalid\/key" }, correlationId: "fixture" }]), /endpoint secrets/);
});
