# M18 live acceptance — agent-authored Cactus resolver

## Acceptance result

M18 is complete. A fresh root investigator, pinned to the unchanged installation World, recognized that it lacked deterministic Cactus organization discovery. It authored a bounded Python capability with offline fixtures, corrected several rejected schema definitions from controller feedback, and successfully called `capability_create`. Qwatch then built, tested, smoke-invoked, immutably published, and atomically activated the extension for the selected run. The same old AgentRun immediately called `capability_invoke` and received a second successful result.

No operator wrote or published the generated capability. The only operator changes made during acceptance were platform repairs for two independently falsified assumptions: explicit-egress DNS inside rootless Fabric (M18D) and optional event identity in atomic PostgreSQL activation (M18E).

## Selected scope

- DAO: `jx797styv5nr2pwpq37mhsn1dx8cckpz` (`Let's Get HAI`)
- Run: `js7dd4f6t7fphmgfxrxwcnfdq58ccagg`
- Fresh conversation: `jh72m28qsxbes48nteev0aj5vx8ccsr1`
- AgentRun: `agent-run-e32b0164-6c24-4eef-bfef-cd37b03a554d`
- Agent thread: `019ffa3c-17de-73e2-a0f5-694e45db3e66`
- Exact public input: `https://gov.summer.fi/dao`

## Materialized capability

- Extension: `qwatch.extension.cactus_org_page_resolver_v1`
- Alias: `ext_cactus_org_page_resolver`
- Request hash: `733cabf3c9224b205df10daa4109b841ca39c293212ff25a07e92170fba679f1`
- Image digest: `sha256:1f35992e8a85ece2f1a0b4d68b2596bd84f32c0644a44cad0ce3ac2494e0b4cc`
- Parent World: `qwatch.world.self-extending@1`
- Run-local World: `qwatch.world.run-js7dd4f6t7fphmgfxrxwcnfdq58ccagg.qwatch.extension.cactus_org_page_resolver_v1@733cabf3c9224b20`
- Creation tool run: `tool-run-0899c0e6-45f7-43de-b318-68abca04bf65`
- Reinvocation tool run: `tool-run-ec43213f-d487-4342-82a6-c43733286449`
- Materialization evidence: `sha256:5375d98cd4d44e958b7bbbd3233a7ed118c08ecc73d5a2d44d1ac00363757756`
- Activation receipt: `sha256:e0b8450d97f0ed22f2109bbcbe143d431ff16ee0a58a2700f6fffa391b33bd09`

The generated image's 7,680-byte context passed offline tests with exit code 0 and no network. Smoke execution fetched 185,143 bytes from the exact URL and returned 56,615 schema-verified result bytes. Reinvocation succeeded through the stable controller. Both Fabric executions remained disposable, rootless, read-only, capability-free, mount-free, host-namespace-free, resource-bounded, time-bounded, and output-bounded.

## Honest discovery result

The public page payload exposes Lazy Summer Protocol governance on Base (chain 8453), naming `SummerGovernorV2` and presenting OpenZeppelin Governor-shaped data. The agent reported these candidates:

- Governor: `0x4cEeE1b6289624d381383C1Bb42B118d5f2c3274`
- Timelock: `0x447BF9d1485ABDc4C1778025DfdfbE8b894C3796`
- `stSUMR` voting token: `0x7cC488F2681cFC2A5E8A00184bfA94ea6d520D1c`

The agent did not promote page evidence into ownership truth. The run's deterministic contract-surface capability had no relevant Base evidence because its selected repositories concern HAI on Optimism. The three addresses therefore remain page-exposed, on-chain-unverified candidates; bytecode, proxy configuration, deployment identity, ownership, and control are unclassified.

## Isolation and lineage checks

- Installation remains `qwatch.world.self-extending@1`, whose parent remains `qwatch.world.contract-surface@1`.
- Both live M18 investigator AgentRuns remained pinned to `qwatch.world.self-extending@1`.
- Only `run:js7dd4f6t7fphmgfxrxwcnfdq58ccagg` points to the generated successor World.
- The generated World names M18 as its parent and pins the immutable image digest.
- Failed contract validation, build, smoke, and pre-fix activation attempts did not create a run-local pointer.
- Rollback remains a pointer operation; immutable records and receipts remain preserved.

## Complete baseline

`npm test` passed in full:

- production TypeScript/Vite build passed (existing chunk-size advisory only);
- migration/source/data/system-repair baseline: 16 passed;
- Core: 67 passed, 0 failed, 4 integration-only skips;
- Agent API: 60 passed;
- DAO orchestrator: 57 passed;
- repository runner: 7 passed;
- Fabric gateway: 14 passed;
- Fabric isolation, clean bootstrap, production seal, and `docker compose config` validation all passed.

The omitted-ID PostgreSQL regression was additionally executed against the local PostgreSQL service: 1 passed, 0 failed.
