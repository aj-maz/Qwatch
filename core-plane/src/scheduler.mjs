import { createHash, randomUUID } from "node:crypto";

function sha256(value) { return createHash("sha256").update(value).digest("hex"); }

export class WorkflowSchedulerModel {
  constructor({ phases, maxConcurrentRuns = 4 }) {
    if (!Array.isArray(phases) || !phases.length) throw new Error("Scheduler phases are required");
    this.phases = phases;
    this.maxConcurrentRuns = maxConcurrentRuns;
    this.runs = new Map();
    this.cancelCallbacks = new Map();
  }

  createRun({ runId, checkpoints = new Map() }) {
    if (this.runs.has(runId)) throw new Error("Duplicate scheduler run");
    const steps = this.phases.map((key, index) => ({ key, index, attempt: 1, status: index === 0 ? "ready" : "pending", leaseOwner: null, leaseExpiresAt: null, publicationToken: null, inputHash: sha256(`${runId}:${key}`), output: checkpoints.get(key) ?? null, reusedFrom: null }));
    this.runs.set(runId, { runId, status: "queued", attempt: 1, steps, cancelled: false });
    return this.inspect(runId);
  }

  inspect(runId) { return structuredClone(this.runs.get(runId)); }

  activeRunCount() { return [...this.runs.values()].filter((run) => run.status === "running").length; }

  claim({ workerId, now, leaseMs = 60_000 }) {
    const candidates = [];
    for (const run of this.runs.values()) for (const step of run.steps) {
      if (step.status === "running" && step.leaseExpiresAt < now) candidates.push({ run, step, stale: true });
    }
    for (const run of this.runs.values()) for (const step of run.steps) {
      if (step.status === "ready") candidates.push({ run, step, stale: false });
    }
    const selected = candidates.find((entry) => entry.stale) ?? candidates.find((entry) => entry.run.status === "running" || this.activeRunCount() < this.maxConcurrentRuns);
    if (!selected) return null;
    const { run } = selected;
    let { step } = selected;
    if (selected.stale) {
      step.status = "failed";
      step.error = "lease_expired";
      const replacement = { ...step, attempt: step.attempt + 1, status: "ready", leaseOwner: null, leaseExpiresAt: null, publicationToken: null, output: null, reusedFrom: null, error: null };
      run.steps.splice(run.steps.indexOf(step) + 1, 0, replacement);
      step = replacement;
    }
    run.status = "running";
    step.status = "running";
    step.leaseOwner = workerId;
    step.leaseExpiresAt = now + leaseMs;
    step.publicationToken = `publication-${randomUUID()}`;
    return { runId: run.runId, stepKey: step.key, attempt: step.attempt, publicationToken: step.publicationToken, leaseExpiresAt: step.leaseExpiresAt, recoveredStale: selected.stale };
  }

  heartbeat({ runId, stepKey, attempt, workerId, publicationToken, now, leaseMs = 60_000 }) {
    const step = this.current(runId, stepKey, attempt);
    if (step.status !== "running" || step.leaseOwner !== workerId || step.publicationToken !== publicationToken || step.leaseExpiresAt < now) return false;
    step.leaseExpiresAt = now + leaseMs;
    return true;
  }

  current(runId, stepKey, attempt) {
    const run = this.runs.get(runId);
    if (!run) throw new Error("Unknown scheduler run");
    const step = run.steps.find((entry) => entry.key === stepKey && entry.attempt === attempt);
    if (!step) throw new Error("Unknown scheduler step attempt");
    return step;
  }

  publish({ runId, stepKey, attempt, workerId, publicationToken, now, output, skipped = false }) {
    const run = this.runs.get(runId);
    const step = this.current(runId, stepKey, attempt);
    if (run.cancelled) throw new Error("Run is cancelled");
    if (step.status !== "running" || step.leaseOwner !== workerId || step.publicationToken !== publicationToken || step.leaseExpiresAt < now) throw new Error("Publication fence rejected late or unowned worker");
    if (!output || output.valid !== true) throw new Error("Checkpoint output is missing or corrupt");
    step.status = skipped ? "skipped" : "completed";
    step.output = structuredClone(output);
    step.publishedAt = now;
    const next = run.steps.find((entry) => entry.index === step.index + 1 && entry.attempt === 1);
    if (next && next.status === "pending") next.status = "ready";
    if (!next && step.key === this.phases.at(-1)) run.status = "completed";
    return structuredClone(step);
  }

  retry(runId) {
    const prior = this.runs.get(runId);
    if (!prior) throw new Error("Unknown scheduler run");
    prior.attempt += 1;
    prior.status = "queued";
    prior.cancelled = false;
    for (const key of this.phases) {
      const latest = [...prior.steps].reverse().find((entry) => entry.key === key);
      const reusable = ["completed", "skipped"].includes(latest.status) && latest.output?.valid === true;
      const next = { ...latest, attempt: latest.attempt + 1, status: reusable ? latest.status : (key === this.phases[0] || prior.steps.some((entry) => entry.key === this.phases[this.phases.indexOf(key) - 1] && entry.attempt === latest.attempt + 1 && ["completed", "skipped"].includes(entry.status)) ? "ready" : "pending"), leaseOwner: null, leaseExpiresAt: null, publicationToken: null, output: reusable ? structuredClone(latest.output) : null, reusedFrom: reusable ? `${key}:${latest.attempt}` : null, error: null };
      prior.steps.push(next);
    }
    return this.inspect(runId);
  }

  onCancel(runId, callback) { this.cancelCallbacks.set(runId, callback); }

  cancel(runId) {
    const run = this.runs.get(runId);
    if (!run) throw new Error("Unknown scheduler run");
    run.cancelled = true;
    run.status = "cancelled";
    for (const step of run.steps) if (["pending", "ready", "running"].includes(step.status)) step.status = "cancelled";
    this.cancelCallbacks.get(runId)?.({ runId, signal: "SIGTERM", fabric: "remove scoped containers", agents: "interrupt descendants", http: "abort" });
    return this.inspect(runId);
  }
}

export class PostgresScheduler {
  constructor({ store, runEngine, maxConcurrentRuns = 4, cancellation = {} }) {
    this.store = store;
    this.pool = store.pool;
    this.runEngine = runEngine;
    this.maxConcurrentRuns = maxConcurrentRuns;
    this.cancellation = cancellation;
  }

  async claimNext({ workerId, now = new Date().toISOString(), leaseMs = 60_000 }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const active = Number((await client.query("SELECT count(DISTINCT run_id)::int AS count FROM qwatch_core.step_runs WHERE status='running' AND lease_expires_at>$1", [now])).rows[0].count);
      const stale = (await client.query("SELECT * FROM qwatch_core.step_runs WHERE status='running' AND lease_expires_at<$1 ORDER BY lease_expires_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1", [now])).rows[0];
      let step = stale;
      let recoveredStale = false;
      if (stale) {
        const error = await this.store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-scheduler-error-v1", reason: "lease_expired", stepRunId: stale.step_run_id })}\n`, mediaType: "application/json", provenance: { kind: "scheduler-recovery", stepRunId: stale.step_run_id } });
        await client.query("UPDATE qwatch_core.step_runs SET status='failed',error_object_id=$2,completed_at=$3 WHERE step_run_id=$1", [stale.step_run_id, error.objectId, now]);
        const replacementId = `step-run-${randomUUID()}`;
        const replacement = await client.query("INSERT INTO qwatch_core.step_runs(step_run_id,run_id,step_key,capability_version,image_digest,input_object_ids,input_hash,attempt,status,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'ready',$9) RETURNING *", [replacementId, stale.run_id, stale.step_key, stale.capability_version, stale.image_digest, JSON.stringify(stale.input_object_ids), stale.input_hash, stale.attempt + 1, now]);
        step = replacement.rows[0];
        recoveredStale = true;
      } else {
        if (active >= this.maxConcurrentRuns) { await client.query("ROLLBACK"); return null; }
        step = (await client.query("SELECT * FROM qwatch_core.step_runs WHERE status='ready' ORDER BY created_at,step_key,attempt FOR UPDATE SKIP LOCKED LIMIT 1")).rows[0];
      }
      if (!step) { await client.query("ROLLBACK"); return null; }
      const publicationToken = `publication-${randomUUID()}`;
      const leaseExpiresAt = new Date(new Date(now).getTime() + leaseMs).toISOString();
      const claimed = (await client.query("UPDATE qwatch_core.step_runs SET status='running',lease_owner=$2,lease_expires_at=$3,publication_token=$4,started_at=COALESCE(started_at,$5) WHERE step_run_id=$1 RETURNING *", [step.step_run_id, workerId, leaseExpiresAt, publicationToken, now])).rows[0];
      await client.query("COMMIT");
      return { stepRunId: claimed.step_run_id, runId: claimed.run_id, stepKey: claimed.step_key, attempt: claimed.attempt, workerId, publicationToken, leaseExpiresAt, recoveredStale };
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }

  async publish({ stepRunId, workerId, publicationToken, outputObjectIds, now = new Date().toISOString(), skipped = false }) {
    for (const objectId of outputObjectIds ?? []) await this.store.getObjectMetadata(objectId);
    if (!(outputObjectIds?.length)) throw new Error("Published checkpoint requires immutable output objects");
    const status = skipped ? "skipped" : "completed";
    const result = await this.pool.query("UPDATE qwatch_core.step_runs SET status=$5,output_object_ids=$4,published_at=$6,completed_at=$6 WHERE step_run_id=$1 AND status='running' AND lease_owner=$2 AND publication_token=$3 AND lease_expires_at>=$6 RETURNING *", [stepRunId, workerId, publicationToken, JSON.stringify(outputObjectIds), status, now]);
    if (!result.rows[0]) throw new Error("Publication fence rejected late or unowned worker");
    return result.rows[0];
  }

  async heartbeat({ stepRunId, workerId, publicationToken, now = new Date().toISOString(), leaseMs = 60_000 }) {
    const leaseExpiresAt = new Date(new Date(now).getTime() + leaseMs).toISOString();
    const result = await this.pool.query("UPDATE qwatch_core.step_runs SET lease_expires_at=$5 WHERE step_run_id=$1 AND status='running' AND lease_owner=$2 AND publication_token=$3 AND lease_expires_at>=$4 RETURNING lease_expires_at", [stepRunId, workerId, publicationToken, now, leaseExpiresAt]);
    return result.rows[0]?.lease_expires_at ? { accepted: true, leaseExpiresAt: new Date(result.rows[0].lease_expires_at).toISOString() } : { accepted: false };
  }

  async cancel(runId, { now = new Date().toISOString() } = {}) {
    const run = (await this.pool.query("SELECT * FROM qwatch_core.workflow_runs WHERE run_id=$1", [runId])).rows[0];
    if (!run) throw new Error(`Unknown WorkflowRun: ${runId}`);
    if (["completed", "partial", "failed", "cancelled"].includes(run.status)) return { runId, alreadyTerminal: true };
    const steps = await this.pool.query("SELECT step_run_id FROM qwatch_core.step_runs WHERE run_id=$1 AND status IN ('pending','ready','running') ORDER BY created_at,step_run_id", [runId]);
    const capabilities = await this.pool.query("SELECT capability_run_id FROM qwatch_core.capability_runs WHERE invoking_run_id=$1 AND status IN ('queued','running') ORDER BY created_at,capability_run_id", [runId]);
    for (const step of steps.rows) await this.runEngine.transitionStep(step.step_run_id, "cancelled", { recordedAt: now });
    for (const capability of capabilities.rows) await this.runEngine.transitionCapability(capability.capability_run_id, "cancelled", { recordedAt: now });
    await this.runEngine.transitionWorkflow(runId, "cancelled", { recordedAt: now });
    await Promise.all([this.cancellation.http?.(runId), this.cancellation.agents?.(runId), this.cancellation.fabric?.(runId)].filter(Boolean));
    return { runId, status: "cancelled", propagated: ["http", "agents", "fabric"] };
  }
}
