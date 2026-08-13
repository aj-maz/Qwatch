import assert from "node:assert/strict";
import test from "node:test";

import { validateRepositoryProfilePins } from "../src/phases.mjs";

const repository = (workspaceKey, commit) => ({ workspaceKey, repo: { url: `https://github.com/example/${workspaceKey}`, commit } });

test("accepts only complete repository and primary commit pins at intake", () => {
  const commit = "a".repeat(40);
  assert.equal(validateRepositoryProfilePins({ repo: { commit }, repositories: [repository("core", commit), repository("sdk", "b".repeat(40))] }), true);
});

test("fails intake immediately when any repository pin is empty or truncated", () => {
  const commit = "a".repeat(40);
  assert.throws(
    () => validateRepositoryProfilePins({ repo: { commit: "" }, repositories: [repository("core", ""), repository("sdk", commit.slice(0, 12))] }),
    /invalid commit pins for 2 source\(s\): core, sdk/,
  );
});
