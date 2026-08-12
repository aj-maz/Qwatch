import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import {
  buildLegacyConvexImportPlan,
  LegacyConvexProjection,
  readLegacyConvexExport,
} from "../core-plane/src/legacy-convex-importer.mjs";
import { EXPECTED_TABLES } from "../core-plane/src/legacy-convex-contract.mjs";
import { writeConvexExport } from "../scripts/data-baseline.mjs";
import { legacyExportFixture } from "./fixtures/legacy-export-fixture.mjs";

const temporaryDirectories = [];
const importedAt = "2026-08-12T10:00:00.000Z";

after(async () => {
  await Promise.all(temporaryDirectories.map((directory) => rm(directory, { recursive: true, force: true })));
});

function fixture() {
  return legacyExportFixture({ artifactHash: "a".repeat(64), artifactSize: 42 });
}

test("plans all 22 tables in dependency order with stable legacy references", () => {
  const dataset = fixture();
  const first = buildLegacyConvexImportPlan(dataset, { importedAt, sourceWatermark: "fixture-watermark" });
  const second = buildLegacyConvexImportPlan(dataset, { importedAt, sourceWatermark: "fixture-watermark" });
  assert.deepEqual(first, second);
  assert.deepEqual(Object.keys(first.tableCounts), EXPECTED_TABLES);
  assert.equal(first.totalRecords, Object.values(first.tableCounts).reduce((total, count) => total + count, 0));
  assert.equal(first.records.length, first.totalRecords);
  assert(first.records.every((record) => record.legacyRef.system === "convex"));
  assert(first.records.every((record) => record.legacyRef.importBatchId === first.importBatchId));
  assert(first.records.every((record) => /^legacy-record:[0-9a-f]{64}$/.test(record.nativeRecordId)));
  assert.equal(first.orphanCount, 0);
  assert.deepEqual(first.dependencyIssues, []);

  const byId = new Map(first.records.map((record) => [record.legacyRef.legacyId, record]));
  assert(byId.get("run_completed").importSequence < byId.get("run_successor").importSequence);
  assert(byId.get("run_partial").importSequence < byId.get("run_reverify").importSequence);
  assert.equal(byId.get("message_alpha").legacyRef.legacyCreationTime, 31);
  assert.equal(Object.hasOwn(byId.get("dao_alpha").baseDocument, "latestRunId"), false);
  assert.equal(Object.hasOwn(byId.get("input_alpha").baseDocument, "answeredByFeedbackId"), false);
  assert.equal(first.pointerBindings.length, 4);
});

test("reconstructs exact Convex documents and source ordering through legacyRef lookup", () => {
  const dataset = fixture();
  dataset.tables.daos[0].activeGraphSnapshotId = null;
  const plan = buildLegacyConvexImportPlan(dataset, { importedAt });
  const projection = new LegacyConvexProjection(plan);
  for (const table of EXPECTED_TABLES) assert.deepEqual(projection.list(table), dataset.tables[table]);
  assert.deepEqual(projection.get("daos", "dao_alpha"), dataset.tables.daos[0]);
  assert.equal(projection.get("daos", "missing"), null);
  const native = projection.getNativeRecord("messages", "message_alpha");
  assert.equal(native.legacyRef.table, "messages");
  assert.equal(native.legacyRef.nativeObjectOrRecordId, native.nativeRecordId);
});

test("reports pre-existing orphans and dependency cycles without fabricating targets", () => {
  const dataset = fixture();
  dataset.tables.messages[0].graphSnapshotId = "graph_missing";
  dataset.tables.daoRuns.find((run) => run._id === "run_completed").parentRunId = "run_successor";
  const plan = buildLegacyConvexImportPlan(dataset, { importedAt });
  assert.equal(plan.orphanCount, 1);
  assert.equal(plan.report.orphans[0].targetLegacyId, "graph_missing");
  assert.equal(plan.report.orphans[0].reason, "target_missing");
  assert.equal(plan.references.find((reference) => reference.targetLegacyId === "graph_missing").targetRecordId, null);
  assert(plan.dependencyIssues.some((issue) => issue.kind === "dependency_cycle" && issue.id === "run_completed"));
  assert.deepEqual(new LegacyConvexProjection(plan).get("messages", "message_alpha"), dataset.tables.messages[0]);
});

test("reads an extracted logical export and reconciles its exact ordering hash", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "qwatch-m2a-export-"));
  temporaryDirectories.push(directory);
  const dataset = fixture();
  await writeConvexExport(dataset, directory);
  const loaded = await readLegacyConvexExport(directory);
  const plan = buildLegacyConvexImportPlan(loaded, { importedAt });
  assert.deepEqual(loaded.tables, dataset.tables);
  assert.match(plan.orderingHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(plan.report.totalRecords, plan.records.length);
});
