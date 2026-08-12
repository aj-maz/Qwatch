import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  DEFERRED_POINTER_FIELDS,
  EXPECTED_TABLES,
  IMPORT_STAGES,
  NATIVE_TARGETS,
  REFERENCE_FIELDS,
} from "./legacy-convex-contract.mjs";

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

function stableId(kind, ...parts) {
  return `${kind}:${sha256(parts.join("\0"))}`;
}

function clone(value) {
  return structuredClone(value);
}

export async function readLegacyConvexExport(exportDirectory) {
  const tables = {};
  for (const table of EXPECTED_TABLES) {
    const target = path.join(exportDirectory, table, "documents.jsonl");
    let content;
    try {
      content = await readFile(target, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`Convex export is missing ${table}/documents.jsonl`);
      throw error;
    }
    tables[table] = content.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`Invalid JSON in ${table}/documents.jsonl line ${index + 1}`);
      }
    });
  }
  return { tables };
}

function validateDataset(dataset) {
  if (!dataset?.tables || typeof dataset.tables !== "object") throw new Error("Legacy Convex dataset must contain tables");
  const recordsByLegacyId = new Map();
  for (const table of EXPECTED_TABLES) {
    const documents = dataset.tables[table];
    if (!Array.isArray(documents)) throw new Error(`Legacy Convex dataset is missing table ${table}`);
    for (const [sourcePosition, document] of documents.entries()) {
      if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error(`Invalid document in ${table} at position ${sourcePosition}`);
      if (typeof document._id !== "string" || !document._id) throw new Error(`Missing _id in ${table} at position ${sourcePosition}`);
      if (!Number.isFinite(document._creationTime)) throw new Error(`Missing _creationTime for ${table}:${document._id}`);
      if (recordsByLegacyId.has(document._id)) throw new Error(`Duplicate logical ID ${document._id} in ${table} and ${recordsByLegacyId.get(document._id).table}`);
      recordsByLegacyId.set(document._id, { table, document, sourcePosition });
    }
  }
  const unexpected = Object.keys(dataset.tables).filter((table) => !EXPECTED_TABLES.includes(table));
  if (unexpected.length) throw new Error(`Unexpected Convex tables: ${unexpected.sort().join(", ")}`);
  return recordsByLegacyId;
}

function parentOrdered(documents, parentField, table, dependencyIssues) {
  const remaining = documents.map((document, sourcePosition) => ({ document, sourcePosition }));
  const ids = new Set(remaining.map(({ document }) => document._id));
  const emitted = new Set();
  const ordered = [];
  while (remaining.length) {
    const ready = remaining.filter(({ document }) => {
      const parent = document[parentField];
      return !parent || !ids.has(parent) || emitted.has(parent);
    });
    if (!ready.length) {
      for (const { document } of remaining) {
        dependencyIssues.push({ kind: "dependency_cycle", table, id: document._id, field: parentField, targetId: document[parentField] });
      }
      ordered.push(...remaining);
      break;
    }
    for (const entry of ready) {
      ordered.push(entry);
      emitted.add(entry.document._id);
      remaining.splice(remaining.indexOf(entry), 1);
    }
  }
  return ordered;
}

function orderedEntries(dataset, dependencyIssues) {
  const result = [];
  for (const stage of IMPORT_STAGES) {
    for (const table of stage.tables) {
      const documents = dataset.tables[table];
      const entries = table === "daoRuns"
        ? parentOrdered(documents, "parentRunId", table, dependencyIssues)
        : table === "graphSnapshots"
          ? parentOrdered(documents, "parentSnapshotId", table, dependencyIssues)
          : documents.map((document, sourcePosition) => ({ document, sourcePosition }));
      for (const entry of entries) result.push({ ...entry, table, stage: stage.key });
    }
  }
  if (result.length !== EXPECTED_TABLES.reduce((total, table) => total + dataset.tables[table].length, 0)) {
    throw new Error("Import stage contract did not cover every logical record");
  }
  return result;
}

export function buildLegacyConvexImportPlan(dataset, { importBatchId, sourceWatermark = null, importedAt = new Date().toISOString() } = {}) {
  const recordsByLegacyId = validateDataset(dataset);
  const sourcePayload = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, dataset.tables[table]]));
  const sourceExportHash = `sha256:${sha256(canonicalJson(sourcePayload))}`;
  const batchId = importBatchId ?? `qwatch.import.convex.${sourceExportHash.slice(7, 23)}@1`;
  const dependencyIssues = [];
  const ordered = orderedEntries(dataset, dependencyIssues);
  const records = ordered.map(({ table, document, sourcePosition, stage }, index) => {
    const nativeRecordId = stableId("legacy-record", "convex", table, document._id);
    const baseDocument = clone(document);
    for (const field of DEFERRED_POINTER_FIELDS[table] ?? []) {
      if (document[field] !== undefined && document[field] !== null) delete baseDocument[field];
    }
    return {
      nativeRecordId,
      nativeTarget: NATIVE_TARGETS[table],
      table,
      sourcePosition,
      importSequence: index + 1,
      importStage: stage,
      baseDocument,
      documentHash: `sha256:${sha256(canonicalJson(document))}`,
      legacyRef: {
        system: "convex",
        table,
        legacyId: document._id,
        legacyCreationTime: document._creationTime,
        nativeObjectOrRecordId: nativeRecordId,
        importBatchId: batchId,
      },
    };
  });
  const nativeByLegacyId = new Map(records.map((record) => [record.legacyRef.legacyId, record]));
  const references = [];
  const pointerBindings = [];
  for (const record of records) {
    const document = dataset.tables[record.table][record.sourcePosition];
    for (const [field, targetShape] of Object.entries(REFERENCE_FIELDS[record.table] ?? {})) {
      const isArray = targetShape.endsWith("[]");
      const targetTable = targetShape.replace(/\[\]$/, "");
      const values = isArray ? document[field] ?? [] : document[field] === undefined || document[field] === null ? [] : [document[field]];
      if (!Array.isArray(values)) throw new Error(`${record.table}:${document._id}.${field} must be an array`);
      for (const [ordinal, value] of values.entries()) {
        if (typeof value !== "string" || !value) throw new Error(`${record.table}:${document._id}.${field} contains an invalid reference`);
        const target = nativeByLegacyId.get(value);
        const resolved = target?.table === targetTable;
        const reference = {
          referenceId: stableId("legacy-reference", record.nativeRecordId, field, String(ordinal)),
          sourceRecordId: record.nativeRecordId,
          field,
          ordinal,
          targetTable,
          targetLegacyId: value,
          targetRecordId: resolved ? target.nativeRecordId : null,
          resolutionStatus: resolved ? "resolved" : "orphan",
          reason: resolved ? null : target ? `target_table_mismatch:${target.table}` : "target_missing",
        };
        references.push(reference);
        if ((DEFERRED_POINTER_FIELDS[record.table] ?? new Set()).has(field)) {
          pointerBindings.push({
            bindingId: stableId("legacy-pointer", record.nativeRecordId, field, String(ordinal)),
            sourceRecordId: record.nativeRecordId,
            field,
            ordinal,
            isArray,
            value,
            targetRecordId: reference.targetRecordId,
            resolutionStatus: reference.resolutionStatus,
          });
        }
      }
    }
  }
  const tableCounts = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, dataset.tables[table].length]));
  const ordering = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, dataset.tables[table].map((document) => document._id)]));
  const orphans = references.filter((reference) => reference.resolutionStatus === "orphan");
  const report = {
    schemaVersion: "qwatch-legacy-convex-import-report-v1",
    importBatchId: batchId,
    sourceExportHash,
    sourceWatermark,
    importedAt: new Date(importedAt).toISOString(),
    tableCounts,
    totalRecords: records.length,
    referenceCount: references.length,
    orphanCount: orphans.length,
    orderingHash: `sha256:${sha256(canonicalJson(ordering))}`,
    orphans: orphans.map(({ sourceRecordId, field, ordinal, targetTable, targetLegacyId, reason }) => ({ sourceRecordId, field, ordinal, targetTable, targetLegacyId, reason })),
    dependencyIssues,
  };
  return { ...report, records, references, pointerBindings, report };
}

export class LegacyConvexProjection {
  constructor(plan) {
    this.records = new Map(plan.records.map((record) => [`${record.table}\0${record.legacyRef.legacyId}`, record]));
    this.bindings = new Map();
    for (const binding of plan.pointerBindings) {
      const list = this.bindings.get(binding.sourceRecordId) ?? [];
      list.push(binding);
      this.bindings.set(binding.sourceRecordId, list);
    }
  }

  getNativeRecord(table, legacyId) {
    const record = this.records.get(`${table}\0${legacyId}`);
    return record ? clone(record) : null;
  }

  get(table, legacyId) {
    const record = this.records.get(`${table}\0${legacyId}`);
    if (!record) return null;
    const document = clone(record.baseDocument);
    for (const binding of (this.bindings.get(record.nativeRecordId) ?? []).sort((left, right) => left.ordinal - right.ordinal)) {
      if (binding.isArray) {
        if (!Array.isArray(document[binding.field])) document[binding.field] = [];
        document[binding.field][binding.ordinal] = clone(binding.value);
      } else document[binding.field] = clone(binding.value);
    }
    if (`sha256:${sha256(canonicalJson(document))}` !== record.documentHash) throw new Error(`Legacy projection hash mismatch: ${table}:${legacyId}`);
    return document;
  }

  list(table) {
    return [...this.records.values()]
      .filter((record) => record.table === table)
      .sort((left, right) => left.sourcePosition - right.sourcePosition)
      .map((record) => this.get(table, record.legacyRef.legacyId));
  }
}

async function ensureImportEvent(store, plan, worldRevisionId) {
  const eventId = `migration-convex-import-${plan.sourceExportHash.slice(7, 39)}`;
  const existing = await store.pool.query("SELECT 1 FROM qwatch_core.events WHERE event_id=$1", [eventId]);
  if (existing.rowCount) return;
  try {
    await store.appendEvent({
      eventId,
      eventType: "migration.convex.imported",
      scope: { kind: "installation" },
      worldRevisionId,
      actor: { kind: "migration", milestone: "M2A" },
      correlationId: plan.importBatchId,
      payloadObjectId: plan.reportObjectId,
      occurredAt: plan.importedAt,
      recordedAt: plan.importedAt,
      provenance: { sourceSystem: "convex", sourceExportHash: plan.sourceExportHash },
    });
  } catch (error) {
    if (error?.code !== "23505") throw error;
    const committed = await store.pool.query("SELECT 1 FROM qwatch_core.events WHERE event_id=$1", [eventId]);
    if (!committed.rowCount) throw error;
  }
}

export async function applyLegacyConvexImportPlan(store, plan, { worldRevisionId } = {}) {
  const active = worldRevisionId ? { worldRevisionId } : await store.getActiveWorld({ kind: "installation" });
  if (!active?.worldRevisionId) throw new Error("A World revision is required for legacy import");
  const existing = await store.pool.query("SELECT * FROM qwatch_core.legacy_import_batches WHERE import_batch_id=$1", [plan.importBatchId]);
  if (existing.rowCount) {
    if (existing.rows[0].source_export_hash !== plan.sourceExportHash) throw new Error(`Conflicting import batch: ${plan.importBatchId}`);
    const completedPlan = { ...plan, reportObjectId: existing.rows[0].report_object_id };
    await ensureImportEvent(store, completedPlan, active.worldRevisionId);
    return { importBatchId: plan.importBatchId, alreadyImported: true, reportObjectId: completedPlan.reportObjectId };
  }

  const reportObject = await store.putObject({
    bytes: canonicalJson(plan.report, true),
    mediaType: "application/json",
    createdAt: plan.importedAt,
    provenance: { kind: "legacy-convex-import-report", importBatchId: plan.importBatchId },
  });
  const client = await store.pool.connect();
  let concurrentReportObjectId = null;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["qwatch_core.legacy_convex_import"]);
    const raced = await client.query("SELECT source_export_hash,report_object_id FROM qwatch_core.legacy_import_batches WHERE import_batch_id=$1", [plan.importBatchId]);
    if (raced.rowCount) {
      if (raced.rows[0].source_export_hash !== plan.sourceExportHash) throw new Error(`Conflicting import batch: ${plan.importBatchId}`);
      concurrentReportObjectId = raced.rows[0].report_object_id;
    } else {
      await client.query(
        `INSERT INTO qwatch_core.legacy_import_batches(import_batch_id,source_system,source_world_revision_id,source_export_hash,source_watermark,table_counts,total_records,reference_count,orphan_count,ordering_hash,report_object_id,imported_at)
         VALUES($1,'convex',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [plan.importBatchId, active.worldRevisionId, plan.sourceExportHash, plan.sourceWatermark, JSON.stringify(plan.tableCounts), plan.totalRecords, plan.referenceCount, plan.orphanCount, plan.orderingHash, reportObject.objectId, plan.importedAt],
      );
      for (const record of plan.records) {
        await client.query(
          `INSERT INTO qwatch_core.legacy_records(native_record_id,source_system,logical_table,legacy_id,legacy_creation_time,native_target,import_batch_id,import_stage,source_position,import_sequence,base_document,document_hash)
           VALUES($1,'convex',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [record.nativeRecordId, record.table, record.legacyRef.legacyId, record.legacyRef.legacyCreationTime, record.nativeTarget, plan.importBatchId, record.importStage, record.sourcePosition, record.importSequence, JSON.stringify(record.baseDocument), record.documentHash],
        );
      }
      for (const reference of plan.references) {
        await client.query(
          `INSERT INTO qwatch_core.legacy_references(reference_id,import_batch_id,source_record_id,field_name,ordinal,target_table,target_legacy_id,target_record_id,resolution_status,reason)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [reference.referenceId, plan.importBatchId, reference.sourceRecordId, reference.field, reference.ordinal, reference.targetTable, reference.targetLegacyId, reference.targetRecordId, reference.resolutionStatus, reference.reason],
        );
      }
      for (const binding of plan.pointerBindings) {
        await client.query(
          `INSERT INTO qwatch_core.legacy_pointer_bindings(binding_id,import_batch_id,source_record_id,field_name,ordinal,value,target_record_id,resolution_status)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [binding.bindingId, plan.importBatchId, binding.sourceRecordId, binding.field, binding.ordinal, JSON.stringify(binding.value), binding.targetRecordId, binding.resolutionStatus],
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  const completedPlan = { ...plan, reportObjectId: concurrentReportObjectId ?? reportObject.objectId };
  await ensureImportEvent(store, completedPlan, active.worldRevisionId);
  return { importBatchId: plan.importBatchId, alreadyImported: concurrentReportObjectId !== null, reportObjectId: completedPlan.reportObjectId };
}

export async function getPostgresLegacyProjection(store, table, legacyId) {
  const result = await store.pool.query(
    "SELECT native_record_id,base_document,document_hash FROM qwatch_core.legacy_records WHERE source_system='convex' AND logical_table=$1 AND legacy_id=$2",
    [table, legacyId],
  );
  if (!result.rowCount) return null;
  const record = result.rows[0];
  const document = clone(record.base_document);
  const bindings = await store.pool.query(
    "SELECT field_name,ordinal,value FROM qwatch_core.legacy_pointer_bindings WHERE source_record_id=$1 ORDER BY field_name,ordinal",
    [record.native_record_id],
  );
  for (const binding of bindings.rows) document[binding.field_name] = clone(binding.value);
  if (`sha256:${sha256(canonicalJson(document))}` !== record.document_hash) throw new Error(`Legacy projection hash mismatch: ${table}:${legacyId}`);
  return document;
}
