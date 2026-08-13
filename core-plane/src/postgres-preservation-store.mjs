import { randomUUID, createHash } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const { Pool } = pg;
const MIGRATIONS = ["001_preservation_kernel", "002_legacy_convex_import", "003_legacy_files_resources", "004_shadow_projections", "005_agent_runs", "006_agent_run_recovery", "007_world_tool_gateway", "008_fabric_recovery_registry", "009_generic_run_engine", "010_scheduler_projections", "011_nonterminal_lease_heartbeats"];

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function scopeParts(scope) {
  if (scope?.kind === "installation") return { scopeKind: "installation", scopeId: null, scopeKey: "installation:" };
  if (!scope || !["dao", "case", "run"].includes(scope.kind) || typeof scope.id !== "string" || !scope.id) throw new Error("Invalid Core scope");
  return { scopeKind: scope.kind, scopeId: scope.id, scopeKey: `${scope.kind}:${scope.id}` };
}

function fromWorldRow(row) {
  return row?.lockfile ?? null;
}

function fromEventRow(row) {
  if (!row) return null;
  return {
    eventId: row.event_id,
    eventType: row.event_type,
    globalSequence: Number(row.global_sequence),
    scopeSequence: Number(row.scope_sequence),
    occurredAt: new Date(row.occurred_at).toISOString(),
    recordedAt: new Date(row.recorded_at).toISOString(),
    worldRevisionId: row.world_revision_id,
    scope: row.scope_kind === "installation" ? { kind: "installation" } : { kind: row.scope_kind, id: row.scope_id },
    actor: row.actor,
    correlationId: row.correlation_id,
    causationId: row.causation_id,
    payloadObjectId: row.payload_object_id,
    provenance: row.provenance,
  };
}

function catalogRecord(row) {
  return {
    kind: row.kind,
    id: row.logical_id,
    version: row.version,
    lifecycleState: row.lifecycle_state,
    manifestObjectId: row.manifest_object_id,
    createdAt: new Date(row.created_at).toISOString(),
    createdByAgentRunId: row.created_by_agent_run_id,
    metadata: row.metadata,
  };
}

export class PostgresPreservationStore {
  constructor({ databaseUrl, objectRoot, pool = null }) {
    this.pool = pool ?? new Pool({ connectionString: databaseUrl, max: 10 });
    this.objectRoot = path.resolve(objectRoot);
  }

  async initialize() {
    await mkdir(path.join(this.objectRoot, "sha256"), { recursive: true });
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["qwatch_core.schema_migrations"]);
      await client.query("CREATE SCHEMA IF NOT EXISTS qwatch_core");
      await client.query("CREATE TABLE IF NOT EXISTS qwatch_core.schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT clock_timestamp())");
      for (const version of MIGRATIONS) {
        const applied = await client.query("SELECT 1 FROM qwatch_core.schema_migrations WHERE version = $1", [version]);
        if (applied.rowCount) continue;
        const migration = await readFile(new URL(`../migrations/${version}.sql`, import.meta.url), "utf8");
        await client.query(migration);
        await client.query("INSERT INTO qwatch_core.schema_migrations(version) VALUES ($1)", [version]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }

  async putObject({ bytes, mediaType, semanticHash = null, createdAt, createdByRunId = null, provenance = {} }) {
    const content = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const byteHash = sha256(content);
    const objectId = `sha256:${byteHash}`;
    const objectPath = path.join(this.objectRoot, "sha256", byteHash);
    try {
      const handle = await open(objectPath, "wx", 0o600);
      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (sha256(await readFile(objectPath)) !== byteHash) throw new Error(`Stored object bytes are corrupt: ${objectId}`);
    }
    const timestamp = createdAt ?? new Date().toISOString();
    const storageLocations = [{ kind: "file", key: `sha256/${byteHash}` }];
    await this.pool.query(
      `INSERT INTO qwatch_core.objects(object_id, media_type, byte_hash, semantic_hash, size_bytes, created_at, created_by_run_id, provenance, storage_locations)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (object_id) DO NOTHING`,
      [objectId, mediaType, byteHash, semanticHash, content.length, timestamp, createdByRunId, JSON.stringify(provenance), JSON.stringify(storageLocations)],
    );
    const result = await this.pool.query("SELECT * FROM qwatch_core.objects WHERE object_id = $1", [objectId]);
    const row = result.rows[0];
    if (!row || row.byte_hash !== byteHash || Number(row.size_bytes) !== content.length || row.media_type !== mediaType) {
      throw new Error(`Conflicting immutable object metadata: ${objectId}`);
    }
    return {
      objectId,
      mediaType: row.media_type,
      byteHash: row.byte_hash,
      semanticHash: row.semantic_hash,
      size: Number(row.size_bytes),
      createdAt: new Date(row.created_at).toISOString(),
      createdByRunId: row.created_by_run_id,
      provenance: row.provenance,
      storageLocations: row.storage_locations,
    };
  }

  async getObjectMetadata(objectId) {
    const result = await this.pool.query("SELECT * FROM qwatch_core.objects WHERE object_id = $1", [objectId]);
    const row = result.rows[0];
    if (!row) throw new Error(`Unknown object: ${objectId}`);
    return {
      objectId: row.object_id,
      mediaType: row.media_type,
      byteHash: row.byte_hash,
      semanticHash: row.semantic_hash,
      size: Number(row.size_bytes),
      createdAt: new Date(row.created_at).toISOString(),
      createdByRunId: row.created_by_run_id,
      provenance: row.provenance,
      storageLocations: row.storage_locations,
    };
  }

  async getObject(objectId) {
    const metadata = await this.getObjectMetadata(objectId);
    const bytes = await readFile(path.join(this.objectRoot, "sha256", metadata.byteHash));
    if (bytes.length !== metadata.size || sha256(bytes) !== metadata.byteHash) throw new Error(`Stored object verification failed: ${objectId}`);
    return { metadata, bytes };
  }

  async publishCatalogVersion({ kind, id, version, lifecycleState = "published", manifestObjectId, createdAt, createdByAgentRunId = null, metadata = {} }) {
    const timestamp = createdAt ?? new Date().toISOString();
    const record = { kind, id, version, lifecycleState, manifestObjectId: manifestObjectId ?? null, createdAt: new Date(timestamp).toISOString(), createdByAgentRunId, metadata };
    await this.pool.query(
      `INSERT INTO qwatch_core.catalog_versions(kind, logical_id, version, lifecycle_state, manifest_object_id, created_at, created_by_agent_run_id, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (kind, logical_id, version) DO NOTHING`,
      [kind, id, version, lifecycleState, manifestObjectId ?? null, timestamp, createdByAgentRunId, JSON.stringify(metadata)],
    );
    const stored = await this.getCatalogVersion(kind, id, version);
    if (JSON.stringify(canonicalize(stored)) !== JSON.stringify(canonicalize(record))) throw new Error(`Conflicting immutable catalog version: ${kind}/${id}@${version}`);
    return stored;
  }

  async getCatalogVersion(kind, id, version) {
    const result = await this.pool.query("SELECT * FROM qwatch_core.catalog_versions WHERE kind=$1 AND logical_id=$2 AND version=$3", [kind, id, version]);
    const row = result.rows[0];
    if (!row) throw new Error(`Unknown catalog version: ${kind}/${id}@${version}`);
    return catalogRecord(row);
  }

  async createWorldRevision(world) {
    const { scopeKind, scopeId, scopeKey } = scopeParts(world.scope);
    if (world.parentWorldRevisionId) await this.getWorldRevision(world.parentWorldRevisionId);
    for (const binding of Object.values(world.capabilityBindings ?? {})) await this.getCatalogVersion("capability", binding.id, binding.version);
    const record = {
      worldRevisionId: world.worldRevisionId,
      parentWorldRevisionId: world.parentWorldRevisionId ?? null,
      scope: world.scope,
      scopeKey,
      rootAgentProfileVersion: world.rootAgentProfileVersion,
      cognitiveRouterVersion: world.cognitiveRouterVersion,
      capabilityBindings: world.capabilityBindings ?? {},
      workflowBindings: world.workflowBindings ?? {},
      toolCatalogVersion: world.toolCatalogVersion ?? null,
      imageDigests: world.imageDigests ?? {},
      deploymentBindings: world.deploymentBindings ?? {},
      datasetBindings: world.datasetBindings ?? {},
      resourceBindings: world.resourceBindings ?? {},
      schedules: world.schedules ?? [],
      subscriptions: world.subscriptions ?? [],
      compatibilityBindings: world.compatibilityBindings ?? {},
      createdByAgentRunId: world.createdByAgentRunId ?? null,
      createdAt: world.createdAt ?? new Date().toISOString(),
    };
    await this.pool.query(
      `INSERT INTO qwatch_core.world_revisions(world_revision_id,parent_world_revision_id,scope_kind,scope_id,lockfile,created_by_agent_run_id,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (world_revision_id) DO NOTHING`,
      [record.worldRevisionId, record.parentWorldRevisionId, scopeKind, scopeId, JSON.stringify(record), record.createdByAgentRunId, record.createdAt],
    );
    const stored = await this.getWorldRevision(record.worldRevisionId);
    if (JSON.stringify(canonicalize(stored)) !== JSON.stringify(canonicalize(record))) throw new Error(`Conflicting immutable World revision: ${record.worldRevisionId}`);
    return stored;
  }

  async getWorldRevision(worldRevisionId) {
    const result = await this.pool.query("SELECT lockfile FROM qwatch_core.world_revisions WHERE world_revision_id=$1", [worldRevisionId]);
    const world = fromWorldRow(result.rows[0]);
    if (!world) throw new Error(`Unknown World revision: ${worldRevisionId}`);
    return world;
  }

  async getActiveWorld(scope) {
    const { scopeKey } = scopeParts(scope);
    const result = await this.pool.query("SELECT * FROM qwatch_core.active_worlds WHERE scope_key=$1", [scopeKey]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      scope: row.scope_kind === "installation" ? { kind: "installation" } : { kind: row.scope_kind, id: row.scope_id },
      scopeKey: row.scope_key,
      worldRevisionId: row.world_revision_id,
      previousWorldRevisionId: row.previous_world_revision_id,
      changedAt: new Date(row.changed_at).toISOString(),
      actor: row.actor,
    };
  }

  async setActiveWorld({ scope, worldRevisionId, expectedCurrent = undefined, changedAt, actor = { kind: "operator" } }) {
    const world = await this.getWorldRevision(worldRevisionId);
    const { scopeKind, scopeId, scopeKey } = scopeParts(scope);
    if (world.scopeKey !== scopeKey) throw new Error(`World ${worldRevisionId} belongs to ${world.scopeKey}, not ${scopeKey}`);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [scopeKey]);
      const currentResult = await client.query("SELECT * FROM qwatch_core.active_worlds WHERE scope_key=$1 FOR UPDATE", [scopeKey]);
      const current = currentResult.rows[0]?.world_revision_id ?? null;
      if (expectedCurrent !== undefined && current !== expectedCurrent) throw new Error(`Active World compare-and-swap failed for ${scopeKey}`);
      await client.query(
        `INSERT INTO qwatch_core.active_worlds(scope_kind,scope_id,world_revision_id,previous_world_revision_id,changed_at,actor)
         VALUES($1,$2,$3,$4,$5,$6)
         ON CONFLICT(scope_key) DO UPDATE SET world_revision_id=EXCLUDED.world_revision_id, previous_world_revision_id=EXCLUDED.previous_world_revision_id, changed_at=EXCLUDED.changed_at, actor=EXCLUDED.actor`,
        [scopeKind, scopeId, worldRevisionId, current, changedAt ?? new Date().toISOString(), JSON.stringify(actor)],
      );
      await client.query("COMMIT");
      return await this.getActiveWorld(scope);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async activateWorld({ scope, worldRevisionId, expectedCurrent, changedAt, actor = { kind: "activation-controller" }, event }) {
    const world = await this.getWorldRevision(worldRevisionId); const { scopeKind, scopeId, scopeKey } = scopeParts(scope);
    if (world.scopeKey !== scopeKey || event.worldRevisionId !== worldRevisionId) throw new Error("Atomic activation World/scope mismatch");
    if (event.payloadObjectId) await this.getObjectMetadata(event.payloadObjectId);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN"); await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [scopeKey]);
      const currentResult = await client.query("SELECT * FROM qwatch_core.active_worlds WHERE scope_key=$1 FOR UPDATE", [scopeKey]); const current = currentResult.rows[0]?.world_revision_id ?? null;
      if (current !== expectedCurrent) throw new Error(`Active World compare-and-swap failed for ${scopeKey}`);
      const sequenceResult = await client.query("SELECT COALESCE(MAX(scope_sequence),0)+1 AS next FROM qwatch_core.events WHERE scope_key=$1", [scopeKey]);
      const eventId = event.eventId ?? randomUUID();
      const timestamp = event.recordedAt ?? changedAt ?? new Date().toISOString();
      const eventResult = await client.query(`INSERT INTO qwatch_core.events(event_id,event_type,scope_kind,scope_id,scope_sequence,occurred_at,recorded_at,world_revision_id,actor,correlation_id,causation_id,payload_object_id,provenance) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, [eventId, event.eventType, scopeKind, scopeId, Number(sequenceResult.rows[0].next), event.occurredAt ?? timestamp, timestamp, worldRevisionId, JSON.stringify(event.actor ?? actor), event.correlationId ?? eventId, event.causationId ?? null, event.payloadObjectId ?? null, JSON.stringify(event.provenance ?? {})]);
      await client.query(`INSERT INTO qwatch_core.active_worlds(scope_kind,scope_id,world_revision_id,previous_world_revision_id,changed_at,actor) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(scope_key) DO UPDATE SET world_revision_id=EXCLUDED.world_revision_id,previous_world_revision_id=EXCLUDED.previous_world_revision_id,changed_at=EXCLUDED.changed_at,actor=EXCLUDED.actor`, [scopeKind, scopeId, worldRevisionId, current, changedAt ?? timestamp, JSON.stringify(actor)]);
      await client.query("COMMIT"); return { event: fromEventRow(eventResult.rows[0]), pointer: await this.getActiveWorld(scope) };
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  async appendEvent(input) {
    const client = await this.pool.connect();
    const { scopeKind, scopeId, scopeKey } = scopeParts(input.scope);
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [scopeKey]);
      const sequenceResult = await client.query("SELECT COALESCE(MAX(scope_sequence),0)+1 AS next FROM qwatch_core.events WHERE scope_key=$1", [scopeKey]);
      const eventId = input.eventId ?? randomUUID();
      const timestamp = input.recordedAt ?? new Date().toISOString();
      const result = await client.query(
        `INSERT INTO qwatch_core.events(event_id,event_type,scope_kind,scope_id,scope_sequence,occurred_at,recorded_at,world_revision_id,actor,correlation_id,causation_id,payload_object_id,provenance)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [eventId, input.eventType, scopeKind, scopeId, Number(sequenceResult.rows[0].next), input.occurredAt ?? timestamp, timestamp, input.worldRevisionId ?? null, JSON.stringify(input.actor ?? {}), input.correlationId ?? eventId, input.causationId ?? null, input.payloadObjectId ?? null, JSON.stringify(input.provenance ?? {})],
      );
      await client.query("COMMIT");
      return fromEventRow(result.rows[0]);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
