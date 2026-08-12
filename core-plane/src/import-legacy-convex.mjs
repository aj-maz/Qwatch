import {
  applyLegacyConvexImportPlan,
  buildLegacyConvexImportPlan,
  readLegacyConvexExport,
} from "./legacy-convex-importer.mjs";
import { PostgresPreservationStore } from "./postgres-preservation-store.mjs";

const exportDirectory = process.argv[2];
if (!exportDirectory) throw new Error("Usage: node src/import-legacy-convex.mjs <extracted-convex-export-directory>");
if (!process.env.CORE_DATABASE_URL) throw new Error("CORE_DATABASE_URL is required");

const store = new PostgresPreservationStore({
  databaseUrl: process.env.CORE_DATABASE_URL,
  objectRoot: process.env.CORE_OBJECT_ROOT ?? "/core-objects",
});

try {
  await store.initialize();
  const dataset = await readLegacyConvexExport(exportDirectory);
  const plan = buildLegacyConvexImportPlan(dataset, {
    importBatchId: process.env.CORE_IMPORT_BATCH_ID,
    sourceWatermark: process.env.CORE_IMPORT_WATERMARK ?? null,
  });
  const result = await applyLegacyConvexImportPlan(store, plan);
  process.stdout.write(`${JSON.stringify({ ...result, report: plan.report }, null, 2)}\n`);
} finally {
  await store.close();
}
