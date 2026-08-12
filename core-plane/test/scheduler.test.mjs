import assert from "node:assert/strict";
import test from "node:test";

import { LEGACY_BOOTSTRAP_PHASES } from "../../shared/legacy-workflow.mjs";
import { WorkflowSchedulerModel } from "../src/scheduler.mjs";

function output(key) { return { valid: true, objectId: `sha256:${key.padEnd(64, "0").slice(0, 64)}` }; }

test("recovers death stale-first at every legacy step boundary without double publication", () => {
  for (const deathIndex of LEGACY_BOOTSTRAP_PHASES.keys()) {
    const scheduler = new WorkflowSchedulerModel({ phases: LEGACY_BOOTSTRAP_PHASES, maxConcurrentRuns: 1 });
    scheduler.createRun({ runId: `run-death-${deathIndex}` });
    for (let index = 0; index < LEGACY_BOOTSTRAP_PHASES.length; index += 1) {
      const lease = scheduler.claim({ workerId: "worker-a", now: index * 1000, leaseMs: 100 });
      assert.equal(lease.stepKey, LEGACY_BOOTSTRAP_PHASES[index]);
      if (index === deathIndex) {
        const recovered = scheduler.claim({ workerId: "worker-b", now: index * 1000 + 101, leaseMs: 100 });
        assert.equal(recovered.recoveredStale, true);
        assert.equal(recovered.stepKey, lease.stepKey);
        assert.equal(recovered.attempt, 2);
        assert.throws(() => scheduler.publish({ runId: lease.runId, stepKey: lease.stepKey, attempt: lease.attempt, workerId: "worker-a", publicationToken: lease.publicationToken, now: index * 1000 + 102, output: output(`late-${index}`) }), /fence/);
        scheduler.publish({ runId: recovered.runId, stepKey: recovered.stepKey, attempt: recovered.attempt, workerId: "worker-b", publicationToken: recovered.publicationToken, now: index * 1000 + 102, output: output(`recovered-${index}`) });
      } else {
        scheduler.publish({ runId: lease.runId, stepKey: lease.stepKey, attempt: lease.attempt, workerId: "worker-a", publicationToken: lease.publicationToken, now: index * 1000 + 1, output: output(`normal-${index}`) });
      }
    }
    assert.equal(scheduler.inspect(`run-death-${deathIndex}`).status, "completed");
  }
});

test("retry reuses valid terminal checkpoints and rebuilds corrupt checkpoints", () => {
  const scheduler = new WorkflowSchedulerModel({ phases: ["intake", "graph", "assembly"] });
  scheduler.createRun({ runId: "run-retry" });
  for (const [index, key] of ["intake", "graph"].entries()) {
    const lease = scheduler.claim({ workerId: "worker", now: index, leaseMs: 100 });
    scheduler.publish({ ...lease, workerId: "worker", now: index + 1, output: output(key) });
  }
  const graph = scheduler.inspect("run-retry").steps.find((step) => step.key === "graph");
  scheduler.runs.get("run-retry").steps.find((step) => step.key === "graph" && step.attempt === graph.attempt).output.valid = false;
  const retried = scheduler.retry("run-retry");
  const intake2 = retried.steps.find((step) => step.key === "intake" && step.attempt === 2);
  const graph2 = retried.steps.find((step) => step.key === "graph" && step.attempt === 2);
  assert.equal(intake2.status, "completed");
  assert.equal(intake2.reusedFrom, "intake:1");
  assert.equal(graph2.status, "ready");
  assert.equal(graph2.output, null);
});

test("heartbeat requires exact ownership and cancellation propagates to all execution domains", () => {
  const scheduler = new WorkflowSchedulerModel({ phases: ["intake", "assembly"] });
  scheduler.createRun({ runId: "run-cancel" });
  const lease = scheduler.claim({ workerId: "worker", now: 0, leaseMs: 100 });
  assert.equal(scheduler.heartbeat({ ...lease, workerId: "wrong", now: 10, leaseMs: 100 }), false);
  assert.equal(scheduler.heartbeat({ ...lease, workerId: "worker", now: 10, leaseMs: 100 }), true);
  let propagated;
  scheduler.onCancel("run-cancel", (value) => { propagated = value; });
  const cancelled = scheduler.cancel("run-cancel");
  assert.equal(cancelled.status, "cancelled");
  assert(cancelled.steps.every((step) => step.status === "cancelled"));
  assert.deepEqual(propagated, { runId: "run-cancel", signal: "SIGTERM", fabric: "remove scoped containers", agents: "interrupt descendants", http: "abort" });
  assert.throws(() => scheduler.publish({ ...lease, workerId: "worker", now: 11, output: output("cancelled") }), /cancelled/);
});

test("bounded concurrency refuses a second run until one active run finishes", () => {
  const scheduler = new WorkflowSchedulerModel({ phases: ["only"], maxConcurrentRuns: 1 });
  scheduler.createRun({ runId: "run-one" });
  scheduler.createRun({ runId: "run-two" });
  const first = scheduler.claim({ workerId: "one", now: 0, leaseMs: 100 });
  assert.equal(first.runId, "run-one");
  assert.equal(scheduler.claim({ workerId: "two", now: 1, leaseMs: 100 }), null);
  scheduler.publish({ ...first, workerId: "one", now: 2, output: output("one") });
  assert.equal(scheduler.claim({ workerId: "two", now: 3, leaseMs: 100 }).runId, "run-two");
});
