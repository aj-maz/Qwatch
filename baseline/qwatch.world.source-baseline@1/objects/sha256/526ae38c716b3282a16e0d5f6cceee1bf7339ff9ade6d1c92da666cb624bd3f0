import assert from "node:assert/strict";
import test from "node:test";

import { dashboardConversationDisposition } from "../src/conversation-scope.mjs";

test("reuses a conversation scoped to the dashboard run", () => {
  assert.equal(
    dashboardConversationDisposition(
      { daoId: "dao-1", runId: "run-1" },
      { daoId: "dao-1", runId: "run-1" },
    ),
    "reuse",
  );
});

test("replaces DAO-wide and other-run conversations before dashboard creation", () => {
  assert.equal(
    dashboardConversationDisposition(
      { daoId: "dao-1", runId: undefined },
      { daoId: "dao-1", runId: "run-1" },
    ),
    "replace",
  );
  assert.equal(
    dashboardConversationDisposition(
      { daoId: "dao-1", runId: "run-2" },
      { daoId: "dao-1", runId: "run-1" },
    ),
    "replace",
  );
});

test("rejects a conversation belonging to another DAO", () => {
  assert.equal(
    dashboardConversationDisposition(
      { daoId: "dao-2", runId: "run-1" },
      { daoId: "dao-1", runId: "run-1" },
    ),
    "wrong_dao",
  );
});
