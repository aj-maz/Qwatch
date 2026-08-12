# M1A — Core preservation records

Status: complete

Completed: 2026-08-12

## Scope

This milestone implements the preservation kernel's first durable contracts: immutable objects, catalog versions, World revisions, ordered events, and atomic active-World pointers. It does not route application traffic or mirror legacy mutations; those are M1B.

## Implementation

- Added the canonical PostgreSQL migration for:
  - immutable object metadata and storage locations;
  - immutable catalog versions with lifecycle validation;
  - immutable World lockfiles and parent lineage;
  - append-only events with global identity order, per-scope order, correlation, causation, World, and payload references; and
  - mutable active-World pointers whose prior value is retained for rollback.
- Added PostgreSQL triggers that reject updates and deletes on objects, catalog versions, World revisions, and events.
- Added generated non-null scope keys so installation scope remains valid while per-scope event uniqueness and pointer identity remain enforceable.
- Added a durable file-backed conformance adapter that:
  - stores and verifies content-addressed bytes;
  - refuses conflicting metadata for an existing immutable object;
  - validates catalog lifecycle and manifest-object references;
  - validates World parent and capability-binding references;
  - appends and fsyncs journal events;
  - reconstructs event sequences after reopen;
  - validates payload, World, and causation references;
  - atomically renames active-pointer files; and
  - performs compare-and-swap activation and pointer-only rollback.
- Serialized journal and pointer operations within one adapter instance and cleaned temporary files on idempotent/conflicting immutable writes.

## Test evidence

Command:

~~~text
npm run test:baseline
~~~

Result:

- Core preservation kernel: 5 passed, 0 failed.
- Migration baseline: 4 passed, 0 failed.
- Agent API: 32 passed, 0 failed.
- DAO orchestrator: 34 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- React TypeScript/Vite build: passed.
- Compose validation: passed.

The kernel tests cover byte corruption, immutable-write conflicts, missing catalog bindings, persistent event sequence recovery, correlation/causation reads, atomic activation, failed compare-and-swap, rollback, and PostgreSQL scope/immutability declarations.

## Known limitations

- PostgreSQL is the canonical production record schema, but this milestone does not yet start a Core Postgres service or execute the DDL in the application Compose project. M1B introduces the service boundary and routing/mirroring integration.
- The file adapter serializes writers within one process. It is a conformance and recovery adapter, not the final multi-process production journal; PostgreSQL transactions and constraints become authoritative when the Core service is connected.
- World validation currently resolves parent Worlds and capability bindings. Workflow, dataset, deployment, image, resource, and tool-catalog referential gates are added as those catalogs are materialized by later milestones.
- Active-pointer changes are durable but are not yet accompanied by activation events; M1B introduces command/event correlation around routing changes.

## Rollback

Revert the milestone commit. The current application does not read or write `core-plane` storage, so no traffic, Convex record, named volume, or service rollback is needed.
