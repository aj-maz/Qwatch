import assert from "node:assert/strict";
import test from "node:test";

import { ConversationStore, DashboardStore, FEEDBACK_LEARNING_MAP, FeedbackLearningStore } from "../src/product-cells.mjs";

function dashboardSpec(title = "Security operations") {
  return { schemaVersion: "qwatch-dashboard-v1", catalogVersion: "qwatch-dashboard-catalog-v1", title, intent: { audience: "Security council", objective: "Triage risks", horizon: "current baseline" }, blocks: [{ id: "urgent-attention", component: "attention.queue", componentVersion: 1, data: { dataset: "attention.list", params: { limit: 8 } }, layout: { columns: 12, zone: "primary", emphasis: "high" }, interactions: [] }], inputRequests: [] };
}

test("dashboard regeneration validates schemas, selects latest, hydrates, and rebuilds projections", () => {
  const store = new DashboardStore(); assert.equal(store.catalog().components.length, 5); assert.equal(store.catalog().datasets.length, 5); assert.equal(store.catalog().feedbackCapabilities.length, 7);
  store.persist({ dashboardId: "dash-1", daoId: "dao-1", runId: "run-1", spec: dashboardSpec(), createdAt: "2026-08-12T00:00:00Z" });
  store.persist({ dashboardId: "dash-2", daoId: "dao-1", runId: "run-1", spec: dashboardSpec("Regenerated"), createdAt: "2026-08-12T00:01:00Z" });
  assert.equal(store.latest("run-1").dashboardId, "dash-2"); const hydrated = store.hydrate("run-1", { "attention.list": [{ id: "attention:1" }] }, { observedBlocks: [{ chainId: 1, blockNumber: 1 }] });
  assert.equal(hydrated.blocks[0].rows[0].id, "attention:1"); assert.equal(hydrated.observedBlocks[0].blockNumber, 1); assert.equal(store.rebuildProjection()[0].dashboardId, "dash-2");
  assert.throws(() => store.persist({ dashboardId: "bad", runId: "run-1", spec: { ...dashboardSpec(), schemaVersion: "bad" } }), /Unsupported/);
});

test("all seven feedback types, requests, and learning reviews preserve append-only truth", () => {
  assert.equal(Object.keys(FEEDBACK_LEARNING_MAP).length, 7); const store = new FeedbackLearningStore({ evidenceRefs: ["fact:1"] });
  store.createRequest({ requestId: "request-answer", daoId: "dao-1", expiresAt: "2026-08-13T00:00:00Z" }); store.createRequest({ requestId: "request-dismiss", daoId: "dao-1" }); store.createRequest({ requestId: "request-expire", daoId: "dao-1", expiresAt: "2026-08-11T00:00:00Z" });
  const cases = [
    ["attention.acknowledge@1", "attention_item", { note: "seen" }], ["attention.mark_expected@1", "attention_item", { reason: "Approved deployment" }], ["attention.change_priority@1", "attention_item", { priority: "high", reason: "Active upgrade" }], ["attention.resolve@1", "attention_item", { resolution: "Signer rotated" }], ["entity.identify_wallet@1", "wallet", { displayName: "Treasury", operationalRole: "Custodian" }], ["change.classify@1", "material_change", { classification: "expected", reason: "Proposal executed" }], ["dashboard.block_preference@1", "dashboard_block", { rating: "useful" }],
  ];
  cases.forEach(([capability, kind, input], index) => store.append({ feedbackId: `feedback-${index}`, daoId: "dao-1", runId: "run-1", capability, target: { kind, id: `${kind}:1` }, input, evidenceRefs: ["fact:1"], requestId: index === 1 ? "request-answer" : null, createdAt: index }));
  store.dismiss("request-dismiss"); store.expire(Date.parse("2026-08-12T00:00:00Z"));
  assert.equal(store.feedback.length, 7); assert.equal(store.requests.find((item) => item.requestId === "request-answer").status, "answered"); assert.equal(store.requests.find((item) => item.requestId === "request-dismiss").status, "dismissed"); assert.equal(store.requests.find((item) => item.requestId === "request-expire").status, "expired");
  assert.equal(store.proposals.length, 6); store.review(store.proposals[0].proposalId, "approved", 10); store.review(store.proposals[1].proposalId, "rejected", 11);
  const projection = store.projection("dao-1", Date.parse("2026-08-12T00:00:00Z")); assert.equal(projection.activeLearnings.length, 1); assert.deepEqual(store.rebuildProjection("dao-1", Date.parse("2026-08-12T00:00:00Z")), projection);
  assert.throws(() => store.append({ feedbackId: "bad", daoId: "dao-1", capability: "attention.resolve@1", target: { kind: "wallet", id: "x" }, input: { resolution: "bad" } }), /target/);
});

test("conversation continuity compacts at eight turns, retains failed user input, and recovers once", () => {
  const store = new ConversationStore(); store.create({ conversationId: "conversation-1", daoId: "dao-1", runId: "run-1", codexThreadId: "thread-old", createdAt: 0 });
  for (let index = 0; index < 8; index += 1) { store.append({ messageId: `user-${index}`, conversationId: "conversation-1", role: "user", body: `question ${index}`, createdAt: index * 2 }); store.append({ messageId: `assistant-${index}`, conversationId: "conversation-1", role: "assistant", body: `answer ${index}`, createdAt: index * 2 + 1 }); }
  store.append({ messageId: "user-failed", conversationId: "conversation-1", role: "user", body: "retain me", createdAt: 20 }); assert.equal(store.failTurn().retainedUserMessage, true); assert.equal(store.listMessages("conversation-1").at(-1).body, "retain me");
  const compacted = store.compact("conversation-1", "Durable evidence summary"); assert.equal(compacted.compacted, true); assert.equal(compacted.conversation.threadEpoch, 2); assert.equal(compacted.continuity.durableSummary, "Durable evidence summary");
  assert.equal(store.recoverThread("conversation-1", "thread-new").codexThreadId, "thread-new"); assert.throws(() => store.recoverThread("conversation-1", "thread-again"), /already_attempted/);
  assert.equal(store.rebuildProjection().messages.length, 17); assert.equal(store.listConversations({ daoId: "dao-1" }).length, 1);
});
