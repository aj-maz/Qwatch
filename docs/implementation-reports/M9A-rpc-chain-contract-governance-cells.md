# M9A — RPC, chain, contract, and governance cells

## Scope

This milestone extracts the RPC provider/resource boundary, read-only calls, pinned chain snapshots, runtime/proxy resolution, timelock and permission replay, bytecode matching, Sourcify lookup, and Tally verification into World-pinned capabilities. It cuts over one immutable binding at a time and retains every compatibility version as a pointer rollback target.

## Implementation

- Added an executable domain-cell dispatcher for all thirteen Section 13.7 interfaces. It delegates provider lifecycle to the retained deterministic registry and provides bounded implementations for sanitized read-only calls, official public discovery, exact chain snapshots, EIP-1967 runtime resolution, timelock crawl, bytecode matching, Sourcify evidence, permission replay, and Tally evidence.
- Preserved the exact ten-method RPC allowlist, provider precedence/failover/cooldown behavior, opaque private endpoint handling, DNS/private-network rejection, response/time bounds, and credential-free descriptions.
- Added explicit block-hash snapshots and ensured runtime code/storage reads use the pinned block. Per-contract RPC failure produces `rpc_error` plus a warning while successful candidates remain usable.
- Added 100,000-block event chunks, a 25,000-log ceiling, deterministic target/holder ordering, owner evidence, and warning-based partial behavior for governance crawls.
- Reused immutable/library-aware bytecode comparison and bounded selector fallback; added ordered full/partial Sourcify lookup with a 2 MiB ceiling and deployment compiler evidence.
- Published thirteen candidate capability versions. M5 already owned several `@1` IDs, so M9A correctly created immutable `@2` successors instead of mutating those records.
- Created thirteen successive domain Worlds and five progressive tool-catalog Worlds. Each domain World changes one capability binding. Each catalog successor changes exactly one public alias and the corresponding World binding. The final installation pointer is `qwatch.world.m9a.tool.05-governance-proposal-read@1`.
- Added `docs/domain-cell-operations.md` with allowlist, evidence, verification, and pointer rollback procedures.

## Test evidence

M9A deterministic fixtures prove:

- repeated chain snapshots return the same chain/block/hash/provider evidence;
- proxy implementation/admin and implementation bytecode resolve at the pinned block;
- one failed contract remains an explicit partial warning without hiding successful evidence;
- endpoint path secrets never appear in snapshot, call, registration, or provider output;
- write-capable RPC methods are rejected before network use;
- immutable and library byte regions are recovered for a full match;
- Sourcify full-to-partial fallback is ordered and bounded;
- timelock failure becomes a warning, while permission grant replay and owner evidence remain deterministic; and
- public discovery tries no more than three HTTPS documentation candidates and returns no endpoint.

The World test publishes all thirteen `@2` candidates, verifies an 18-revision direct-parent chain, proves every domain revision changes exactly one capability binding, proves every progressive catalog changes exactly one alias, runs bootstrap twice idempotently, and rolls the active pointer back/forward with compare-and-swap.

Focused results: DAO orchestrator 41/41 passed. Core 36 runnable tests passed, zero failed, with three PostgreSQL-only tests skipped (all certified on fresh databases in M8B). Live Core contains 18 M9A revisions, and readiness returned HTTP 200 on final `qwatch.world.m9a.tool.05-governance-proposal-read@1` with healthy mirror and ready Agent Broker.

Full retained baseline:

~~~text
npm run test:baseline
~~~

Result: build, migration/replay, Core, Agent API, DAO orchestrator, repository runner, Fabric Gateway, Fabric isolation, and Compose validation passed.

## Known limitations

- The extracted cells currently share the DAO orchestrator process and provider registry; their catalog interfaces and World versions are independent, while physical service splitting remains optional until independent scaling or deployment demands it.
- Public discovery still receives candidates from the existing bounded discovery agent. The deterministic cell owns validation, the three-candidate ceiling, and selection, not web search.
- Existing runs remain pinned to their prior tool catalog by design. M11 shadow replay will compare candidate and legacy Worlds over recorded fixtures before final activation policy is sealed.

## Rollback

Compare-and-swap to the direct parent World to revert the latest alias, or to `qwatch.world.scheduler@1` to revert the whole family. Restore the corresponding World Router/DAO image if code rollback is also required. Keep every `@2` capability, progressive tool catalog, World revision, and event immutable.
