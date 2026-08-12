# Logical Convex import operations

This runbook imports a consistent logical Convex export into immutable Core records. It never reads Convex's internal PostgreSQL tables and never mutates or deletes the source export.

## 1. Declare the watermark

Use a short write pause or a Convex logical export with a consistent watermark. Record the operator-approved watermark in a protected change record. Do not start a cutover from an export captured while unbounded writes continue.

## 2. Verify the export first

Extract the Convex snapshot ZIP into a protected directory with the full 22-table `<table>/documents.jsonl` layout. Run the M0C verifier, including the read-only analysis artifact copy and golden selection:

~~~text
node scripts/data-baseline.mjs verify-export <extracted-export> \
  --artifact-root <read-only-analysis-data-copy> \
  --golden-selection <selection.json>
~~~

Resolve missing tables, invalid JSON, duplicate IDs, broken fixture references, and artifact failures before importing. Preserve the export and verification output outside Git.

## 3. Run the immutable import

Mount the verified export read-only into a one-shot World Router image on the existing Compose network:

~~~text
docker compose run --rm --no-deps \
  -e CORE_IMPORT_WATERMARK=<declared-watermark> \
  --mount type=bind,src=<absolute-extracted-export>,dst=/legacy-export,readonly \
  world-router npm run import:legacy-convex -- /legacy-export
~~~

The service resolves the active installation World, derives a deterministic batch ID from the canonical export hash, writes a content-addressed reconciliation report, imports all logical records in dependency order, and appends `migration.convex.imported`. `CORE_IMPORT_BATCH_ID` may be supplied only when the operator needs a predeclared identifier; reusing it for different bytes is rejected.

Import order is:

1. DAO base documents without mutable projection pointers.
2. Evidence sources.
3. Runs in parent order.
4. Run sources, phases, events, artifacts, and manifests.
5. Graph snapshots in parent order.
6. Graph nodes, edges, uncertainties, and jobs.
7. Conversations, dashboards, input requests, feedback, proposals, and learnings.
8. RPC provider/staging metadata and messages.
9. Deferred DAO and answered-request projection pointers.

Every source document receives a stable native record ID and this immutable lookup envelope:

~~~text
system: convex
table: <logical-table>
legacyId: <original _id>
legacyCreationTime: <original _creationTime>
nativeObjectOrRecordId: <stable native ID>
importBatchId: <deterministic batch ID>
~~~

## 4. Inspect reconciliation and orphans

The command prints only the import result and safe reconciliation report. Confirm:

- all 22 table counts match the verified export;
- `totalRecords` equals the sum of table counts;
- the ordering hash matches the pre-import plan;
- every expected reference is counted; and
- every orphan or dependency cycle is an explained pre-existing source condition.

Orphans are retained with their exact target table/ID and a `target_missing` or table-mismatch reason. The importer does not fabricate a target and does not silently drop the source document. Do not proceed to projection cutover with an unexplained orphan.

## 5. Idempotence and rollback

Repeating the same import is safe, including concurrent attempts: the same batch, records, report object, and deterministic event are reused. The same batch ID with different source bytes is rejected.

Rollback means continuing to read and write the unchanged legacy Convex deployment. Imported Core records are immutable, isolated shadow truth and require no deletion. Do not remove `core-postgres-data` or `core-objects`; retain them with the source export and report as migration evidence.
