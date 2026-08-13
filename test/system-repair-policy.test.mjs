import assert from "node:assert/strict";
import test from "node:test";

import { repairCheckpointPolicy, repairFailureSignature } from "../shared/system-repair-policy.mjs";

test("invalidates the repaired phase and every dependent checkpoint without deleting history", () => {
  assert.deepEqual(repairCheckpointPolicy("intake"), {
    fromPhase: "intake",
    retainedPhases: [],
    invalidatedPhases: ["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"],
    progress: 0,
  });
  assert.deepEqual(repairCheckpointPolicy("facts").invalidatedPhases, ["facts", "interpretation", "assembly"]);
  assert.deepEqual(repairCheckpointPolicy("facts").retainedPhases, ["intake", "graph", "extraction", "resolution", "matching"]);
});

test("deduplicates equivalent failures while ignoring volatile IDs and hashes", () => {
  const first = repairFailureSignature({ component: "repo-runner", phase: "assembly", message: `run abcdefghijklmnopqrstuvwxyz failed at ${"a".repeat(40)} after 123ms` });
  const second = repairFailureSignature({ component: "repo-runner", phase: "assembly", message: `run zyxwvutsrqponmlkjihgfedcba failed at ${"b".repeat(40)} after 999ms` });
  assert.equal(first, second);
  assert.notEqual(first, repairFailureSignature({ component: "repo-runner", phase: "assembly", strategyVersion: "2", message: `run zyxwvutsrqponmlkjihgfedcba failed at ${"b".repeat(40)} after 999ms` }));
});
