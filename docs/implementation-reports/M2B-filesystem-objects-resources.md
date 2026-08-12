# M2B — Filesystem objects and RPC resources

Status: complete

Completed: 2026-08-12

## Scope

This milestone imports legacy filesystem truth into Core objects and moves RPC endpoints behind opaque resource records. It covers registered analysis artifacts, graph-job cache entries, registered runner outputs, rebuildable workspace/Git inventory, legacy path bindings, mismatch evidence, active provider secrets, and staging expiry semantics. It does not switch legacy readers or provider execution to Core; M3 and later capability milestones perform those cutovers.

## Implementation

- Added migration 003 for immutable file-import batches, legacy path/object bindings, and scoped resources with protected secret-object references.
- Added deterministic, symlink-safe enumeration of `analysis-data` and `repo-work` copies.
- Publishes every analysis file, graph-job cache entry, and explicitly registered runner output as a content-addressed Core object.
- Inventories remaining workspace files as rebuildable hashes without duplicating their bytes, and resolves Git HEAD/ref commits when available.
- Reconciles artifact size and recorded legacy hash separately from the actual imported byte hash.
- Retains mismatched actual bytes with `hash_mismatch` / `size_mismatch`, retains missing bindings, and emits deterministic `migration.artifact.hash_mismatch` or `migration.artifact.missing` events plus a batch-completion event.
- Resolves legacy `(source kind, path)` bindings back to object metadata without relying on fixed mutable paths.
- Converts usable provider and unexpired/unconsumed staging endpoints into protected secret objects referenced only by opaque resource IDs.
- Produces sanitized provider/staging projections with endpoint and staging secret-reference fields removed. Forgotten and expired rows remain audit-only and receive no reusable secret object.
- Added a one-shot, read-only mounted operator command and runbook tied to the M2A batch/watermark.

## Test evidence

Primary gate:

~~~text
npm run test:baseline
~~~

Result:

- React TypeScript/Vite build: passed.
- Migration/import baseline: 10 passed, 0 failed.
- Core plane: 10 passed, 0 failed, one environment-gated PostgreSQL test skipped in the host run.
- Agent API: 32 passed, 0 failed.
- DAO orchestrator: 37 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

Fresh PostgreSQL gate: 1 passed, 0 failed after applying migrations 001–003. It imported a logical DAO/conversation/provider/staging fixture, published verified analysis and runner bytes, retained workspace inventory, resolved a legacy path back to exact bytes, emitted a missing-artifact event, stored two protected RPC secrets, and proved the resource rows and projections contain no endpoint value.

Pure fixture coverage additionally proves hash mismatch, missing file, graph-cache classification, registered runner output publication, non-published rebuildable source inventory, Git commit resolution, active/staged/expired resource handling, and endpoint absence from safe reports and projections.

## Known limitations

- The live volume copies and logical watermark remain an operator checkpoint and were not captured or imported automatically. Migration 003 is safe to apply without running an import.
- Runner outputs must be explicitly registered by relative path. Everything else under `repo-work` is inventory-only because cloned sources and compiler caches are rebuildable and can be very large.
- Resource secrets currently use the protected Core object volume. A dedicated Resource Broker interface and scoped runtime handle delivery arrive in later resource/capability milestones; no Fabric workload receives Core object access.
- Compatibility provider reads still come from Convex until their later World-bound capability cutover.

## Rollback

Continue using legacy fixed paths and Convex RPC records. Core file/resource imports are additive and immutable; retain `core-postgres-data` and `core-objects` as evidence. No source file, legacy record, provider endpoint, or route is modified by this milestone.
