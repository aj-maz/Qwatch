import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { PostgresPreservationStore } from "../src/postgres-preservation-store.mjs";
import { applyLegacyConvexImportPlan, buildLegacyConvexImportPlan, getPostgresLegacyProjection } from "../src/legacy-convex-importer.mjs";
import { EXPECTED_TABLES } from "../src/legacy-convex-contract.mjs";

const databaseUrl = process.env.CORE_TEST_DATABASE_URL;

test("PostgreSQL store preserves immutable records, pointer CAS, and event ordering", { skip: !databaseUrl }, async () => {
  const suffix = randomUUID();
  const createdAt = "2026-08-12T00:00:00.000Z";
  const store = new PostgresPreservationStore({
    databaseUrl,
    objectRoot: process.env.CORE_TEST_OBJECT_ROOT ?? "/core-objects/integration-tests",
  });
  try {
    await store.initialize();
    const object = await store.putObject({ bytes: `postgres fixture ${suffix}\n`, mediaType: "text/plain", createdAt });
    assert.equal((await store.getObject(object.objectId)).bytes.toString("utf8"), `postgres fixture ${suffix}\n`);
    await assert.rejects(
      store.putObject({ bytes: `postgres fixture ${suffix}\n`, mediaType: "application/json", createdAt }),
      /Conflicting immutable object metadata/,
    );

    const capabilityId = `qwatch.test.postgres-${suffix}`;
    await store.publishCatalogVersion({ kind: "capability", id: capabilityId, version: "1", manifestObjectId: object.objectId, createdAt });
    await assert.rejects(
      store.publishCatalogVersion({ kind: "capability", id: capabilityId, version: "1", lifecycleState: "active", manifestObjectId: object.objectId, createdAt }),
      /Conflicting immutable catalog version/,
    );

    const worldRevisionId = `qwatch.world.postgres-${suffix}@1`;
    await store.createWorldRevision({
      worldRevisionId,
      scope: { kind: "run", id: `run-${suffix}` },
      rootAgentProfileVersion: "qwatch.agent.test@1",
      cognitiveRouterVersion: "qwatch.router.test@1",
      capabilityBindings: { fixture: { id: capabilityId, version: "1" } },
      createdAt,
    });
    const scope = { kind: "run", id: `run-${suffix}` };
    const pointer = await store.setActiveWorld({ scope, worldRevisionId, expectedCurrent: null, changedAt: createdAt });
    assert.equal(pointer.worldRevisionId, worldRevisionId);
    await assert.rejects(
      store.setActiveWorld({ scope, worldRevisionId, expectedCurrent: "not-current" }),
      /compare-and-swap failed/,
    );

    const [first, second] = await Promise.all([
      store.appendEvent({ eventType: "fixture.first", scope, worldRevisionId, actor: { kind: "test" }, correlationId: suffix, occurredAt: createdAt, recordedAt: createdAt }),
      store.appendEvent({ eventType: "fixture.second", scope, worldRevisionId, actor: { kind: "test" }, correlationId: suffix, occurredAt: createdAt, recordedAt: createdAt }),
    ]);
    assert.deepEqual([first.scopeSequence, second.scopeSequence].sort((a, b) => a - b), [1, 2]);
    await assert.rejects(
      store.pool.query("UPDATE qwatch_core.world_revisions SET created_at = clock_timestamp() WHERE world_revision_id = $1", [worldRevisionId]),
      /immutable records cannot be updated or deleted/,
    );

    const tables = Object.fromEntries(EXPECTED_TABLES.map((table) => [table, []]));
    const dao = { _id: `legacy-dao-${suffix}`, _creationTime: 1234, name: "PostgreSQL import fixture", createdAt: 1234 };
    tables.daos.push(dao);
    const plan = buildLegacyConvexImportPlan({ tables }, { importedAt: createdAt });
    const imports = await Promise.all([
      applyLegacyConvexImportPlan(store, plan, { worldRevisionId }),
      applyLegacyConvexImportPlan(store, plan, { worldRevisionId }),
    ]);
    assert.deepEqual(imports.map((result) => result.alreadyImported).sort(), [false, true]);
    assert.deepEqual(await getPostgresLegacyProjection(store, "daos", dao._id), dao);
    const repeated = await applyLegacyConvexImportPlan(store, plan, { worldRevisionId });
    assert.equal(repeated.alreadyImported, true);
    const reconciliation = await store.pool.query("SELECT total_records,orphan_count FROM qwatch_core.legacy_import_batches WHERE import_batch_id=$1", [plan.importBatchId]);
    assert.equal(Number(reconciliation.rows[0].total_records), 1);
    assert.equal(Number(reconciliation.rows[0].orphan_count), 0);
  } finally {
    await store.close();
  }
});
