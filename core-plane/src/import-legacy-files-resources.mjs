import { readFile } from "node:fs/promises";

import { buildLegacyConvexImportPlan, readLegacyConvexExport } from "./legacy-convex-importer.mjs";
import { applyLegacyFilesAndResources, buildLegacyFilesystemImportPlan, buildRpcResourceMigrationPlan } from "./legacy-files-resources.mjs";
import { PostgresPreservationStore } from "./postgres-preservation-store.mjs";

const [exportDirectory, analysisRoot, workspaceRoot] = process.argv.slice(2);
if (!exportDirectory || !analysisRoot || !workspaceRoot) throw new Error("Usage: node src/import-legacy-files-resources.mjs <logical-export> <analysis-root> <workspace-root>");
if (!process.env.CORE_DATABASE_URL) throw new Error("CORE_DATABASE_URL is required");
const watermark = Number(process.env.CORE_IMPORT_WATERMARK);
if (!Number.isFinite(watermark)) throw new Error("CORE_IMPORT_WATERMARK must be the numeric logical export watermark");

const registeredRunnerPaths = process.env.CORE_REGISTERED_RUNNER_PATHS_FILE
  ? JSON.parse(await readFile(process.env.CORE_REGISTERED_RUNNER_PATHS_FILE, "utf8"))
  : [];
if (!Array.isArray(registeredRunnerPaths) || registeredRunnerPaths.some((entry) => typeof entry !== "string")) throw new Error("Registered runner paths must be a JSON string array");

const store = new PostgresPreservationStore({ databaseUrl: process.env.CORE_DATABASE_URL, objectRoot: process.env.CORE_OBJECT_ROOT ?? "/core-objects" });
try {
  await store.initialize();
  const dataset = await readLegacyConvexExport(exportDirectory);
  const logicalPlan = buildLegacyConvexImportPlan(dataset, { sourceWatermark: String(watermark) });
  const filesystemPlan = await buildLegacyFilesystemImportPlan({
    analysisRoot,
    workspaceRoot,
    artifacts: dataset.tables.artifacts,
    registeredRunnerPaths,
    logicalImportBatchId: logicalPlan.importBatchId,
  });
  const resourcePlan = buildRpcResourceMigrationPlan({ tables: dataset.tables, logicalImportBatchId: logicalPlan.importBatchId, watermark });
  const result = await applyLegacyFilesAndResources(store, { filesystemPlan, resourcePlan });
  process.stdout.write(`${JSON.stringify({ ...result, filesystem: filesystemPlan.report, resources: resourcePlan.report }, null, 2)}\n`);
} finally {
  await store.close();
}
