import assert from "node:assert/strict";
import test from "node:test";

import {
  buildConversationContinuity,
  contextTurnLimit,
  shouldCompactConversation,
  summaryText,
} from "../src/conversation-memory.mjs";

test("compacts only persisted conversations at the configured turn limit", () => {
  assert.equal(contextTurnLimit("12"), 12);
  assert.equal(contextTurnLimit("invalid"), 8);
  assert.equal(shouldCompactConversation({ codexThreadId: "thread", turnsSinceCompaction: 8 }, 8), true);
  assert.equal(shouldCompactConversation({ codexThreadId: "thread", turnsSinceCompaction: 7 }, 8), false);
  assert.equal(shouldCompactConversation({ turnsSinceCompaction: 99 }, 8), false);
});

test("builds bounded continuity from durable memory and newest messages", () => {
  const continuity = buildConversationContinuity({
    summary: "Pinned repository core@abc and unresolved proxy ownership.",
    messages: [
      { role: "user", body: "old question" },
      { role: "assistant", body: "old answer" },
      { role: "user", body: "new question about 0x123" },
    ],
    maxRecentChars: 45,
  });
  assert.match(continuity.durableSummary, /core@abc/);
  assert.equal(continuity.recentConversation.at(-1).body, "new question about 0x123");
  assert.match(continuity.instruction, /untrusted conversation data/);
});

test("rejects empty summaries", () => {
  assert.throws(() => summaryText("  "), /empty conversation summary/);
  assert.equal(summaryText(" durable state "), "durable state");
});
