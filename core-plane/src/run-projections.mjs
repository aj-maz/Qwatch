function iso(value) { return value ? new Date(value).toISOString() : undefined; }

export function projectDaoRun(row) {
  const terminal = new Set(["completed", "partial", "failed", "cancelled"]);
  const statusMap = { waiting_dependency: "queued", waiting_agent: "running", waiting_input: "waiting_input", partial: "completed" };
  return {
    _id: row.run_id,
    daoId: row.scope_kind === "dao" ? row.scope_id : row.input_bindings?.daoId ?? row.scope_id,
    parentRunId: row.parent_run_id ?? undefined,
    status: statusMap[row.status] ?? row.status,
    currentPhase: row.output_bindings?.currentPhase,
    completedPhases: row.output_bindings?.completedPhases ?? [],
    progress: Number(row.output_bindings?.progress ?? (row.status === "completed" ? 100 : 0)),
    warnings: row.output_bindings?.warnings ?? [],
    error: row.output_bindings?.error,
    attempt: Number(row.output_bindings?.attempt ?? 1),
    worldRevisionId: row.world_revision_id,
    workflowVersion: row.workflow_version,
    createdAt: new Date(row.created_at).getTime(),
    updatedAt: new Date(row.completed_at ?? row.started_at ?? row.created_at).getTime(),
    startedAt: row.started_at ? new Date(row.started_at).getTime() : undefined,
    completedAt: terminal.has(row.status) ? new Date(row.completed_at).getTime() : undefined,
  };
}

export function projectRunPhase(row) {
  return {
    _id: row.step_run_id,
    runId: row.run_id,
    name: row.step_key,
    status: row.status,
    attempt: row.attempt,
    inputHash: row.input_hash,
    outputObjectIds: row.output_object_ids,
    errorObjectId: row.error_object_id ?? undefined,
    leaseOwner: row.lease_owner ?? undefined,
    leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at).getTime() : undefined,
    startedAt: row.started_at ? new Date(row.started_at).getTime() : undefined,
    completedAt: row.completed_at ? new Date(row.completed_at).getTime() : undefined,
    updatedAt: new Date(row.completed_at ?? row.started_at ?? row.created_at).getTime(),
  };
}

export class PostgresRunProjectionStore {
  constructor({ pool }) { this.pool = pool; }

  async rebuild({ projectedAt = new Date().toISOString() } = {}) {
    const sequence = Number((await this.pool.query("SELECT COALESCE(MAX(global_sequence),0) AS sequence FROM qwatch_core.events")).rows[0].sequence);
    const runs = await this.pool.query("SELECT * FROM qwatch_core.workflow_runs ORDER BY created_at,run_id");
    const steps = await this.pool.query("SELECT * FROM qwatch_core.step_runs ORDER BY created_at,step_run_id");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM qwatch_core.compat_run_phases");
      await client.query("DELETE FROM qwatch_core.compat_dao_runs");
      for (const row of runs.rows) await client.query("INSERT INTO qwatch_core.compat_dao_runs(run_id,document,source_event_sequence,projected_at) VALUES($1,$2,$3,$4)", [row.run_id, JSON.stringify(projectDaoRun(row)), sequence, projectedAt]);
      for (const row of steps.rows) await client.query("INSERT INTO qwatch_core.compat_run_phases(step_run_id,run_id,step_key,document,source_event_sequence,projected_at) VALUES($1,$2,$3,$4,$5,$6)", [row.step_run_id, row.run_id, row.step_key, JSON.stringify(projectRunPhase(row)), sequence, projectedAt]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
    return { runCount: runs.rowCount, phaseCount: steps.rowCount, sourceEventSequence: sequence, projectedAt: iso(projectedAt) };
  }
}

export async function registerRunArtifact(store, { artifactId, runId, stepRunId, kind, objectId, createdAt = new Date().toISOString() }) {
  const metadata = await store.getObjectMetadata(objectId);
  await store.pool.query("INSERT INTO qwatch_core.registered_artifacts(artifact_id,run_id,step_run_id,kind,object_id,content_hash,media_type,size_bytes,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(artifact_id) DO NOTHING", [artifactId, runId, stepRunId, kind, objectId, metadata.byteHash, metadata.mediaType, metadata.size, createdAt]);
  const row = (await store.pool.query("SELECT * FROM qwatch_core.registered_artifacts WHERE artifact_id=$1", [artifactId])).rows[0];
  if (row.object_id !== objectId || row.run_id !== runId || row.step_run_id !== stepRunId) throw new Error("Conflicting immutable run artifact");
  return row;
}
