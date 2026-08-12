import { readLegacyConvexExport } from "./legacy-convex-importer.mjs";
import { PostgresPreservationStore } from "./postgres-preservation-store.mjs";
import { rebuildPostgresShadowProjection, recordProjectionComparison } from "./shadow-projection.mjs";

const [initialExportDirectory, currentExportDirectory] = process.argv.slice(2);
if (!initialExportDirectory || !currentExportDirectory) throw new Error("Usage: node src/rebuild-compare-shadow.mjs <initial-export> <current-export>");
if (!process.env.CORE_DATABASE_URL) throw new Error("CORE_DATABASE_URL is required");

const store = new PostgresPreservationStore({ databaseUrl: process.env.CORE_DATABASE_URL, objectRoot: process.env.CORE_OBJECT_ROOT ?? "/core-objects" });
try {
  await store.initialize();
  const [initial, current] = await Promise.all([readLegacyConvexExport(initialExportDirectory), readLegacyConvexExport(currentExportDirectory)]);
  const rebuilt = await rebuildPostgresShadowProjection(store, initial.tables);
  const comparison = await recordProjectionComparison(store, current.tables, rebuilt, { comparisonKind: "legacy-convex-export" });
  process.stdout.write(`${JSON.stringify(comparison, null, 2)}\n`);
  if (!comparison.match) process.exitCode = 2;
} finally { await store.close(); }
