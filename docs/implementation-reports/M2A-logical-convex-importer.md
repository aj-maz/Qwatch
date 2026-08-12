# M2A — Logical Convex importer

Status: complete

Completed: 2026-08-12

## Scope

This milestone implements immutable logical import and compatibility lookup for all 22 current Convex tables. It preserves source documents, IDs, creation times, table ordering, parent dependencies, references, and deferred mutable pointers. It does not import filesystem bytes or convert RPC endpoints into Resource Broker secrets; those are M2B.

## Implementation

- Centralized the 22-table contract, reference fields, native targets, dependency stages, and deferred projection pointers in `core-plane/src/legacy-convex-contract.mjs` so export verification and import use one schema inventory.
- Added deterministic planning that:
  - validates every table and document;
  - hashes the canonical complete export;
  - derives stable native record/reference/pointer IDs;
  - orders runs and graph snapshots parent-first while retaining source order among peers;
  - records dependency cycles explicitly;
  - strips mutable DAO and answered-request pointers from immutable base documents and restores them through separate bindings;
  - records every reference as resolved or as an explicit orphan without fabricating a target; and
  - produces table counts, total count, reference count, orphan count, ordering hash, and a safe reconciliation report.
- Added exact compatibility projection by `(table, legacyId)` and table source order. Reconstruction verifies the original canonical document hash before returning a document.
- Added PostgreSQL migration 002 with immutable import batches, logical records, references, and pointer bindings plus lookup indexes, constraints, and update/delete rejection triggers.
- Added transactional PostgreSQL application with one advisory-locked import, immutable report-object publication, deterministic `migration.convex.imported` lineage, retry recovery, and concurrent same-batch idempotence.
- Added a one-shot CLI that reads only an extracted logical export directory and resolves the active installation World.
- Added an operator runbook for watermark declaration, pre-verification, read-only mounting, reconciliation review, orphan handling, idempotence, and rollback.

## Test evidence

Primary gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite build: passed.
- Migration/import baseline: 8 passed, 0 failed.
- Core plane: 10 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run.
- Agent API: 32 passed, 0 failed.
- DAO orchestrator: 37 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

Fresh PostgreSQL gate:

~~~text
docker compose run --rm --no-deps \
  -e CORE_TEST_DATABASE_URL=postgresql://qwatch_core:qwatch-core-local-only@core-postgres:5432/<isolated-test-db> \
  -e CORE_TEST_OBJECT_ROOT=/core-objects/m2a-concurrency \
  world-router npm run test:postgres
~~~

Result: 1 passed, 0 failed. The test applied migrations 001 and 002 to a fresh database, concurrently submitted the same import, proved one new and one idempotent result, reconstructed the exact document, reconciled counts/orphans, and retained all prior preservation invariants.

Fixture coverage proves:

- all 22 tables and all 11 golden scenarios are imported;
- `_id`, `_creationTime`, original document shapes, null/optional pointers, and table ordering are exact;
- successor/reverify runs follow their parents;
- stable plans and native IDs reproduce;
- all fixture references resolve;
- a missing graph reference becomes an explicit orphan; and
- a run parent cycle is retained and reported without preventing exact projection.

## Known limitations

- The live environment's logical export and write watermark remain an operator checkpoint. This milestone tested representative and fresh-database imports but did not pause or import the currently running Convex deployment.
- Exact `rpcSecretStaging` documents remain protected inside Core PostgreSQL during M2A so the logical export is complete. M2B converts eligible endpoints to opaque protected resources and retains expired staging rows as non-reusable audit metadata.
- Import is intentionally a one-time epoch. A later export containing changed documents under the same legacy IDs conflicts instead of rewriting immutable truth; M3 handles new writes as journal events and native dataset epochs.
- Orphans are allowed only as explicit migration evidence. Operational approval is required before any later projection cutover with unresolved orphan records.

## Rollback

Continue using the unchanged legacy Convex runtime and ignore the isolated Core import tables. Imported batches, reports, records, and events are immutable and should remain in `core-postgres-data` / `core-objects` as evidence. No legacy record, filesystem artifact, or service route is mutated by the import.
