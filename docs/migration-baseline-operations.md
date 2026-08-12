# Migration baseline operations

This runbook captures logical Convex data and filesystem evidence without treating database implementation files as an application API. Generated runtime baselines may contain credentials and are ignored by Git under `runtime-baseline/`.

## 1. Generate the plan

~~~text
node scripts/data-baseline.mjs plan-live --output runtime-baseline/migration-1
~~~

`plan-live` is a dry run. It resolves all nine Compose volume names and prints:

- the logical Convex snapshot destination and CLI command;
- a read-only Docker mount/copy template for each named volume;
- which sources contain secrets;
- which sources require a quiesced copy; and
- which source is rebuildable.

The plan never reads the Docker socket, mounts a volume, stops a service, exports a record, or writes a credential.

## 2. Protect the destination

Use an operator-owned destination with permissions no broader than `0700`. Keep `convex-config`, `codex-home`, and `core-objects` output outside source control and normal application mounts. The volume copy templates assume each destination directory already exists.

## 3. Create the logical Convex export

Use the `logicalExport.command` from the plan with the self-hosted deployment URL and admin key supplied through the Convex CLI environment. Do not place the admin key in the plan, shell history, report, or Git.

The supported logical layout after extracting the snapshot ZIP is:

~~~text
<export>/daos/documents.jsonl
<export>/evidenceSources/documents.jsonl
...
<export>/messages/documents.jsonl
~~~

Verify all 22 tables, IDs, creation times, references, golden selections, and registered artifact bytes with:

~~~text
node scripts/data-baseline.mjs verify-export <extracted-export> \
  --artifact-root <read-only-analysis-data-copy> \
  --golden-selection <selection.json>
~~~

Artifact verification fails closed when `--artifact-root` is omitted. `--allow-artifact-mismatches` is available only to generate an explicit mismatch inventory; it does not make a mismatched artifact verified.

## 4. Copy named volumes safely

Do not use a live tar of `postgres-data` or `convex-data` as a database backup. The logical Convex export is authoritative for application records. A short declared maintenance/quiescence window or storage-level snapshot is required before copying actively written durable volumes:

- `analysis-data`
- `codex-home`
- `convex-data`
- `core-objects`
- `core-postgres-data`
- `fabric-daemon-data`
- `postgres-data`
- `repo-work`

`core-objects` may contain sensitive evidence and must be copied consistently with `core-postgres-data`. `fabric-daemon-data` is a quiesced M6A compatibility capture but becomes reconstructible from protected Core records and snapshots in M6B. `convex-config` contains secrets but is normally static. `node-modules` is rebuildable. Every generated Docker copy template mounts its source volume read-only, disables networking, uses a read-only container root, and writes only to a fresh bind-mounted destination.

After extracting a volume copy into a protected directory, create and verify its content-addressed file inventory:

~~~text
node scripts/data-baseline.mjs snapshot-filesystem <extracted-volume> <snapshot-directory> --label <volume-name>
node scripts/data-baseline.mjs verify-snapshot <snapshot-directory>
~~~

The snapshot rejects absolute or escaping symlinks, unsupported special files, path traversal, missing objects, size changes, and hash changes.

## 5. Rehearse restore into a fresh target

Never restore over a source volume or nonempty directory. Restore and verify into a newly allocated target:

~~~text
node scripts/data-baseline.mjs restore-snapshot <snapshot-directory> <new-empty-target>
~~~

The restore command verifies the snapshot before writing, refuses a nonempty target, reconstructs files and internal symlinks, reapplies modes after children exist, and compares the complete restored inventory with the immutable manifest.

## 6. Exit evidence

Retain, outside Git when sensitive:

- the source-baseline World and bundle hash;
- the logical export ZIP and verification report;
- table and reference counts;
- the golden selection;
- per-volume snapshot manifests and objects;
- explicit artifact mismatch records, if any; and
- the fresh-target restore verification result.

No later migration stage should begin against live data until an operator has scheduled and completed this environment-specific capture window.
