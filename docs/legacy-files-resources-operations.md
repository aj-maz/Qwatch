# Legacy files and RPC resource migration

Run this only after the M2A logical batch exists and while using the same protected export watermark. Source mounts must be quiesced snapshots or read-only copies; do not import from actively changing volume paths.

## Inputs

- the verified extracted 22-table Convex export;
- a read-only `analysis-data` copy;
- a read-only `repo-work` copy;
- the numeric logical-export watermark; and
- an optional JSON array of registered runner-output paths relative to `repo-work`.

Run the one-shot importer on the Compose network:

~~~text
docker compose run --rm --no-deps \
  -e CORE_IMPORT_WATERMARK=<numeric-watermark> \
  -e CORE_REGISTERED_RUNNER_PATHS_FILE=/migration/runner-paths.json \
  --mount type=bind,src=<absolute-export>,dst=/migration/export,readonly \
  --mount type=bind,src=<absolute-analysis-copy>,dst=/migration/analysis,readonly \
  --mount type=bind,src=<absolute-repo-copy>,dst=/migration/workspaces,readonly \
  --mount type=bind,src=<absolute-runner-paths-json>,dst=/migration/runner-paths.json,readonly \
  world-router npm run import:legacy-files-resources -- \
  /migration/export /migration/analysis /migration/workspaces
~~~

Omit `CORE_REGISTERED_RUNNER_PATHS_FILE` and its mount when no separately registered runner output exists.

## Required review

The safe command output contains hashes, counts, resource IDs, workspace commits, and mismatch records—never endpoint values or secret object IDs. Review that:

- every registered analysis artifact is `verified`, `hash_mismatch`, `size_mismatch`, or `missing`;
- graph-job cache files and registered runner outputs have object bindings;
- rebuildable workspace entries and resolved Git commits are inventoried;
- each mismatch/missing binding has a Core migration event;
- active providers and unexpired, unconsumed staging rows have opaque resource references;
- forgotten/expired rows are audit-only and have no reusable secret object; and
- compatibility projections contain no `endpoint` or staging `secretRef` field.

Actual mismatched bytes are retained as unverified immutable objects alongside the separately recorded expected legacy hash. Never change a hash to make an artifact appear verified.

Rollback continues to use legacy volumes and Convex provider records. Do not delete the imported objects, resources, bindings, or reports; they are isolated migration evidence and are required for later replay comparison.
