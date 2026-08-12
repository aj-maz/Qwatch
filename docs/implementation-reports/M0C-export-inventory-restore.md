# M0C — Export, volume inventory, and restore rehearsal

Status: complete

Completed: 2026-08-12

## Scope

This milestone adds fail-closed verification for logical Convex exports, content-addressed filesystem snapshots, named-volume planning, golden-record selection, and restore into a fresh directory. It does not stop or mutate the currently healthy Qwatch stack.

## Implementation

- Added `scripts/data-baseline.mjs` with commands to:
  - validate the 22-table Convex snapshot directory format;
  - preserve and compare `_id`, `_creationTime`, document order, and table counts;
  - validate typed cross-table references;
  - verify registered artifact paths, sizes, and SHA-256 bytes;
  - capture filesystem directories into immutable SHA-256 objects and snapshot metadata;
  - reject escaping paths/symlinks and unsupported special files;
  - verify snapshot objects and manifests;
  - restore only into a new empty target and compare the full restored inventory; and
  - print a no-write live capture plan for all Compose volumes.
- Added a representative logical fixture covering completed, partial, failed, cancelled, successor, exact-reverify, multi-repository, graph, dashboard, feedback, and conversation records.
- Added round-trip tests for IDs, creation times, ordering, all table counts, references, artifact bytes, golden selection, filesystem modes, internal symlinks, restore, and tamper detection.
- Added `runtime-baseline/` to `.gitignore` because live snapshots can contain Convex admin material and Codex credentials.
- Added an operator runbook that separates the logical export from quiesced volume copying and refuses to bless a live database-file tar as a consistent backup.

## Test evidence

Commands:

~~~text
npm run test:migration-baseline
npm --prefix agent-api test
npm --prefix dao-orchestrator test
npm --prefix repo-runner test
docker compose config --quiet
~~~

Result:

- Migration baseline: 4 passed, 0 failed.
- Logical fixture: all 22 tables, seven run shapes, 11 golden scenarios, stable round-trip ordering, valid references, and verified artifact bytes.
- Filesystem fixture: immutable capture, fresh-target restore, internal symlink/mode comparison, and tamper rejection passed.
- Agent API: 32 passed, 0 failed.
- DAO orchestrator: 34 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- React TypeScript/Vite build and Compose validation: passed through `npm run test:baseline` before the command yielded its retained-suite output at the tool boundary; the retained suites were then rerun directly with exit code zero.

## Live-plan evidence

The dry run discovers exactly:

- `analysis-data`
- `codex-home`
- `convex-config`
- `convex-data`
- `node-modules`
- `postgres-data`
- `repo-work`

It marks all source mounts read-only, identifies `codex-home` and `convex-config` as secret-bearing, requires quiesced copies for actively written durable volumes, and identifies `node-modules` as rebuildable.

## Known limitations

- The live environment-specific logical export and quiesced volume-copy window is an operator checkpoint. It was deliberately not executed while the current stack was healthy and in use. The completed automated restore drill uses representative fixtures; the runbook defines the exact live path.
- ZIP extraction is performed with the operator's archive tool before `verify-export`; the verifier consumes Convex's documented `<table>/documents.jsonl` snapshot layout.
- Artifact rows whose historic hash does not match current fixed-path bytes fail verification. A later importer will retain both values and emit the explicit mismatch event required by the specification.
- Filesystem snapshots reject sockets/devices instead of silently pretending they are durable data. Capture must use a quiesced copy without transient special files.

## Rollback

Revert the milestone commit and remove any separately generated `runtime-baseline/` directory from the protected operator location. No application record, named volume, service, or Docker image was changed by this milestone.
