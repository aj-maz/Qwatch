# M0B — Reproducible source-baseline bundle

Status: complete

Completed: 2026-08-12

## Scope

This milestone freezes the executable legacy source baseline as content-addressed objects with a deterministic manifest. It records local image identity as an explicit runtime observation without allowing host state to change the deterministic bundle hash.

## Implementation

- Added `scripts/source-baseline.mjs` with `capture` and `verify` commands.
- Captured every blob in the selected Git tree, including file mode and Git blob identity, into a SHA-256 object directory.
- Canonicalized the fully resolved Compose model and normalized checkout-local absolute paths.
- Forced Compose interpolation inputs to the documented compatibility defaults so unrelated shell credentials cannot enter the baseline.
- Extracted and asserted inventories for:
  - all 22 Convex tables and 65 exported functions;
  - all 14 public capability aliases and three internal aliases;
  - the exact eight-phase recipe;
  - the dashboard's five components, five datasets, and seven feedback capabilities; and
  - every source file containing current agent profiles/instructions.
- Recorded configured image references in the deterministic manifest.
- Recorded locally available image IDs, registry digests, and platforms in `runtime-observations.json`, which is explicitly excluded from the bundle hash.
- Added a regression test that captures twice, compares the deterministic manifests and resolved Compose bytes, verifies every object, and asserts the normative inventory counts.

## Captured baseline

- World: `qwatch.world.source-baseline@1`
- Source commit: `d2311ff9f410d9330955be53f62133817b2d9740`
- Git tree: `188adfe6ef7a01f873c4e9109f18b56aac1e809e`
- Bundle hash: `sha256:80eaf3df68f35243a37e7a156edc8d8057cf48adbcb6b650c771cd3833b0921b`
- Objects: 92
- Service images observed: 8 of 8

The external Postgres, Convex backend, and Convex dashboard images have registry `RepoDigest` values. Locally built Qwatch services have immutable local image IDs and no registry digest because they have not been published.

## Test evidence

Commands:

~~~text
node scripts/source-baseline.mjs verify baseline/qwatch.world.source-baseline@1
npm run test:baseline
~~~

Result:

- Baseline object/hash verification: passed (92 objects).
- Deterministic double-capture regression: 1 passed, 0 failed.
- React TypeScript/Vite build: passed.
- Agent API: 32 passed, 0 failed.
- DAO orchestrator: 34 passed, 0 failed.
- Repository runner: 5 passed, 0 failed.
- Compose validation: passed.

## Known limitations

- The frozen runtime source is intentionally anchored to the completed M0A commit, immediately before the M0B capture tooling is committed. The capture tooling is migration infrastructure, not part of the wrapped legacy runtime.
- Runtime image observations describe this host and are not part of the deterministic bundle identity. Registry publication/preservation is introduced by later Core/Fabric milestones.
- Compose is resolved with compatibility defaults, not operator-supplied production secrets. No ambient GitHub token or RPC endpoint is captured.
- Golden logical records, volume inventories, snapshots, and restore rehearsal are M0C.

## Rollback

Revert the milestone commit or stop invoking the capture command. The bundle is read-only migration evidence and does not alter services, images, databases, or volumes.
