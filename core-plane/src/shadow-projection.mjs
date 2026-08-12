import { createHash } from "node:crypto";

import { EXPECTED_TABLES } from "./legacy-convex-contract.mjs";

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function canonicalJson(value, pretty = false) {
  return `${JSON.stringify(canonicalize(value), null, pretty ? 2 : undefined)}${pretty ? "\n" : ""}`;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function clone(value) {
  return structuredClone(value);
}

function assertSafeMutation(mutation) {
  if (!EXPECTED_TABLES.includes(mutation.table)) throw new Error(`Unknown shadow table: ${mutation.table}`);
  if (!['upsert', 'delete'].includes(mutation.operation)) throw new Error(`Invalid shadow operation: ${mutation.operation}`);
  if (typeof mutation.legacyId !== "string" || !mutation.legacyId) throw new Error("Shadow mutation legacyId is required");
  if (mutation.operation === "upsert") {
    if (!mutation.document || mutation.document._id !== mutation.legacyId) throw new Error("Shadow upsert document ID does not match legacyId");
    if (!Number.isFinite(mutation.document._creationTime)) throw new Error("Shadow upsert must preserve _creationTime");
    if (["rpcProviders", "rpcSecretStaging"].includes(mutation.table) && ("endpoint" in mutation.document || "secretRef" in mutation.document)) throw new Error("Shadow RPC projections cannot contain endpoint secrets");
  } else if (mutation.document !== undefined && mutation.document !== null) throw new Error("Shadow delete cannot contain a document");
}

export function normalizeShadowMutation(input) {
  const mutation = {
    mutationId: input.mutationId,
    table: input.table,
    legacyId: input.legacyId,
    operation: input.operation,
    document: input.document === undefined ? null : clone(input.document),
    correlationId: input.correlationId,
    occurredAt: new Date(input.occurredAt ?? Date.now()).toISOString(),
  };
  if (typeof mutation.mutationId !== "string" || !mutation.mutationId) throw new Error("mutationId is required");
  if (typeof mutation.correlationId !== "string" || !mutation.correlationId) throw new Error("correlationId is required");
  assertSafeMutation(mutation);
  return mutation;
}

export function rebuildShadowProjection(initialTables, mutations) {
  const records = new Map();
  for (const table of EXPECTED_TABLES) {
    if (!Array.isArray(initialTables[table])) throw new Error(`Initial projection is missing ${table}`);
    for (const document of initialTables[table]) records.set(`${table}\0${document._id}`, clone(document));
  }
  for (const input of mutations) {
    const mutation = normalizeShadowMutation(input);
    const key = `${mutation.table}\0${mutation.legacyId}`;
    if (mutation.operation === "delete") records.delete(key);
    else records.set(key, clone(mutation.document));
  }
  return Object.fromEntries(EXPECTED_TABLES.map((table) => [table, [...records.entries()].filter(([key]) => key.startsWith(`${table}\0`)).map(([, document]) => document)]));
}

export function compareLegacyProjections(expected, actual) {
  const differences = [];
  for (const table of EXPECTED_TABLES) {
    const expectedRows = expected[table] ?? [];
    const actualRows = actual[table] ?? [];
    const expectedById = new Map(expectedRows.map((row) => [row._id, row]));
    const actualById = new Map(actualRows.map((row) => [row._id, row]));
    for (const id of [...new Set([...expectedById.keys(), ...actualById.keys()])].sort()) {
      const left = expectedById.get(id);
      const right = actualById.get(id);
      if (!left) differences.push({ table, id, kind: "unexpected" });
      else if (!right) differences.push({ table, id, kind: "missing" });
      else if (canonicalJson(left) !== canonicalJson(right)) differences.push({ table, id, kind: "shape_or_value", expectedHash: `sha256:${sha256(canonicalJson(left))}`, actualHash: `sha256:${sha256(canonicalJson(right))}` });
    }
    if (expectedRows.map((row) => row._id).join("\0") !== actualRows.map((row) => row._id).join("\0")) differences.push({ table, kind: "ordering" });
  }
  const expectedHash = `sha256:${sha256(canonicalJson(expected))}`;
  const actualHash = `sha256:${sha256(canonicalJson(actual))}`;
  return { match: differences.length === 0, expectedHash, actualHash, differences };
}

async function appendEventOnce(store, input) {
  const existing = await store.pool.query("SELECT 1 FROM qwatch_core.events WHERE event_id=$1", [input.eventId]);
  if (existing.rowCount) return;
  try { await store.appendEvent(input); }
  catch (error) {
    if (error?.code !== "23505") throw error;
    const committed = await store.pool.query("SELECT 1 FROM qwatch_core.events WHERE event_id=$1", [input.eventId]);
    if (!committed.rowCount) throw error;
  }
}

export async function publishShadowMutation(store, input, { worldRevisionId } = {}) {
  const mutation = normalizeShadowMutation(input);
  const active = worldRevisionId ? { worldRevisionId } : await store.getActiveWorld({ kind: "installation" });
  if (!active?.worldRevisionId) throw new Error("A World revision is required for shadow publication");
  const desiredHash = mutation.operation === "upsert" ? `sha256:${sha256(canonicalJson(mutation.document))}` : null;
  const existing = await store.pool.query("SELECT shadow_sequence,logical_table,legacy_id,operation,document_hash,correlation_id FROM qwatch_core.shadow_mutations WHERE mutation_id=$1", [mutation.mutationId]);
  if (existing.rowCount) {
    const row = existing.rows[0];
    if (row.logical_table !== mutation.table || row.legacy_id !== mutation.legacyId || row.operation !== mutation.operation || row.document_hash !== desiredHash || row.correlation_id !== mutation.correlationId) throw new Error(`Conflicting immutable shadow mutation: ${mutation.mutationId}`);
  }
  let objectId = null;
  let documentHash = null;
  if (mutation.operation === "upsert") {
    const bytes = canonicalJson(mutation.document, true);
    documentHash = desiredHash;
    objectId = (await store.putObject({ bytes, mediaType: "application/json", createdAt: mutation.occurredAt, provenance: { kind: "shadow-mutation", mutationId: mutation.mutationId } })).objectId;
  }
  const eventId = `shadow-mutation-${sha256(mutation.mutationId).slice(0, 40)}`;
  const eventType = `legacy.${mutation.table}.${mutation.operation === "upsert" ? "upserted" : "deleted"}`;
  await appendEventOnce(store, { eventId, eventType, scope: { kind: "installation" }, worldRevisionId: active.worldRevisionId, actor: { kind: "legacy-writer" }, correlationId: mutation.correlationId, payloadObjectId: objectId, occurredAt: mutation.occurredAt, recordedAt: mutation.occurredAt, provenance: { mutationId: mutation.mutationId } });
  const result = await store.pool.query(
    `INSERT INTO qwatch_core.shadow_mutations(mutation_id,event_id,logical_table,legacy_id,operation,document_object_id,document_hash,world_revision_id,correlation_id,occurred_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(mutation_id) DO NOTHING RETURNING shadow_sequence`,
    [mutation.mutationId, eventId, mutation.table, mutation.legacyId, mutation.operation, objectId, documentHash, active.worldRevisionId, mutation.correlationId, mutation.occurredAt],
  );
  const sequence = result.rowCount ? Number(result.rows[0].shadow_sequence) : existing.rowCount ? Number(existing.rows[0].shadow_sequence) : Number((await store.pool.query("SELECT shadow_sequence FROM qwatch_core.shadow_mutations WHERE mutation_id=$1", [mutation.mutationId])).rows[0].shadow_sequence);
  if (mutation.operation === "delete") await store.pool.query("DELETE FROM qwatch_core.shadow_projection_records WHERE logical_table=$1 AND legacy_id=$2", [mutation.table, mutation.legacyId]);
  else await store.pool.query(
    `INSERT INTO qwatch_core.shadow_projection_records(logical_table,legacy_id,document,document_hash,projection_position,source_shadow_sequence,projected_at)
     VALUES($1,$2,$3,$4,9000000000000000::bigint+$5,$5,$6)
     ON CONFLICT(logical_table,legacy_id) DO UPDATE SET document=EXCLUDED.document,document_hash=EXCLUDED.document_hash,source_shadow_sequence=EXCLUDED.source_shadow_sequence,projected_at=EXCLUDED.projected_at`,
    [mutation.table, mutation.legacyId, JSON.stringify(mutation.document), documentHash, sequence, mutation.occurredAt],
  );
  const projected = await store.pool.query("SELECT document,document_hash FROM qwatch_core.shadow_projection_records WHERE logical_table=$1 AND legacy_id=$2", [mutation.table, mutation.legacyId]);
  const actualHash = projected.rowCount ? projected.rows[0].document_hash : "sha256:absent";
  const expectedHash = documentHash ?? "sha256:absent";
  const matches = actualHash === expectedHash && (mutation.operation === "delete" ? !projected.rowCount : canonicalJson(projected.rows[0].document) === canonicalJson(mutation.document));
  await store.pool.query(
    `INSERT INTO qwatch_core.projection_comparisons(comparison_id,comparison_kind,expected_hash,actual_hash,match,differences,compared_at)
     VALUES($1,'mutation-echo',$2,$3,$4,$5,$6) ON CONFLICT(comparison_id) DO NOTHING`,
    [`projection-comparison:${sha256(mutation.mutationId).slice(0, 48)}`, expectedHash, actualHash, matches, JSON.stringify(matches ? [] : [{ table: mutation.table, id: mutation.legacyId, kind: "mutation_echo_mismatch" }]), mutation.occurredAt],
  );
  if (!matches) throw new Error(`Shadow projection comparison failed: ${mutation.table}:${mutation.legacyId}`);
  return { alreadyPublished: existing.rowCount > 0, shadowSequence: sequence, eventId };
}

export async function readPostgresShadowMutations(store) {
  const result = await store.pool.query("SELECT * FROM qwatch_core.shadow_mutations ORDER BY shadow_sequence");
  const mutations = [];
  for (const row of result.rows) {
    const document = row.document_object_id ? JSON.parse((await store.getObject(row.document_object_id)).bytes.toString("utf8")) : null;
    mutations.push({ mutationId: row.mutation_id, table: row.logical_table, legacyId: row.legacy_id, operation: row.operation, document, correlationId: row.correlation_id, occurredAt: new Date(row.occurred_at).toISOString() });
  }
  return mutations;
}

export async function rebuildPostgresShadowProjection(store, initialTables) {
  const mutations = await readPostgresShadowMutations(store);
  const projection = rebuildShadowProjection(initialTables, mutations);
  const client = await store.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["qwatch_core.shadow_projection_rebuild"]);
    await client.query("DELETE FROM qwatch_core.shadow_projection_records");
    for (const table of EXPECTED_TABLES) {
      for (const [position, document] of projection[table].entries()) {
        await client.query(
          "INSERT INTO qwatch_core.shadow_projection_records(logical_table,legacy_id,document,document_hash,projection_position,projected_at) VALUES($1,$2,$3,$4,$5,clock_timestamp())",
          [table, document._id, JSON.stringify(document), `sha256:${sha256(canonicalJson(document))}`, position],
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return projection;
}

export async function readPostgresShadowProjection(store) {
  const result = await store.pool.query("SELECT logical_table,document FROM qwatch_core.shadow_projection_records ORDER BY logical_table,projection_position");
  const tables = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, []]));
  for (const row of result.rows) tables[row.logical_table].push(row.document);
  return tables;
}

export async function recordProjectionComparison(store, expected, actual, { comparisonKind = "legacy-convex-fixture", comparedAt = new Date().toISOString() } = {}) {
  const comparison = compareLegacyProjections(expected, actual);
  const comparisonId = `projection-comparison:${sha256(`${comparisonKind}\0${comparison.expectedHash}\0${comparison.actualHash}`).slice(0, 48)}`;
  await store.pool.query(
    `INSERT INTO qwatch_core.projection_comparisons(comparison_id,comparison_kind,expected_hash,actual_hash,match,differences,compared_at)
     VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(comparison_id) DO NOTHING`,
    [comparisonId, comparisonKind, comparison.expectedHash, comparison.actualHash, comparison.match, JSON.stringify(comparison.differences), comparedAt],
  );
  return { comparisonId, ...comparison };
}
