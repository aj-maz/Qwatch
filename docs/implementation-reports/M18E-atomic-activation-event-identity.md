# M18E implementation report — atomic activation event identity

## Outcome

The PostgreSQL atomic World-activation path now gives an omitted event identity the same semantics as ordinary event append: Core generates a UUID once and uses it for both `events.event_id` and the default `correlation_id`. The event insert and active-World pointer change remain in one transaction.

This removes the final storage failure exposed by the live Cactus self-extension attempt. The investigator subsequently created, published, and reinvoked its own resolver without manual capability publication.

## Falsified assumption and fix

`PostgresPreservationStore.appendEvent` already accepted an optional `eventId`, but `activateWorld` inserted `event.eventId` directly into the non-null column. The self-extension publication path intentionally omitted that optional field. PostgreSQL rejected `NULL`, rolled the transaction back, and left no run-local pointer.

`activateWorld` now computes `eventId = event.eventId ?? randomUUID()` before the insert and uses that value for the correlation fallback. Explicit event identities retain their previous behavior.

## Verification

- Targeted PostgreSQL integration: 1 passed, 0 failed. It omits `eventId`, observes a generated UUID and matching correlation ID, and verifies exactly one persisted event.
- The existing stale-CAS case still verifies that a rejected activation records zero events and leaves the prior pointer unchanged.
- Full Core suite: 67 passed, 0 failed, 4 PostgreSQL-only skips. The targeted PostgreSQL case was also run separately against the live local PostgreSQL service.
- Live creation tool run: `tool-run-0899c0e6-45f7-43de-b318-68abca04bf65` (`completed`).
- Live reinvocation tool run: `tool-run-ec43213f-d487-4342-82a6-c43733286449` (`completed`).

## Live immutable receipts

- Extension: `qwatch.extension.cactus_org_page_resolver_v1`
- Alias: `ext_cactus_org_page_resolver`
- Request hash: `733cabf3c9224b205df10daa4109b841ca39c293212ff25a07e92170fba679f1`
- Image digest: `sha256:1f35992e8a85ece2f1a0b4d68b2596bd84f32c0644a44cad0ce3ac2494e0b4cc`
- Run-local World: `qwatch.world.run-js7dd4f6t7fphmgfxrxwcnfdq58ccagg.qwatch.extension.cactus_org_page_resolver_v1@733cabf3c9224b20`
- Parent World: `qwatch.world.self-extending@1`
- Materialization evidence: `sha256:5375d98cd4d44e958b7bbbd3233a7ed118c08ecc73d5a2d44d1ac00363757756`
- Activation receipt: `sha256:e0b8450d97f0ed22f2109bbcbe143d431ff16ee0a58a2700f6fffa391b33bd09`

The build context was 7,680 bytes. Offline fixture tests exited 0 in a networkless rootless container. The exact public URL smoke invocation exited 0 with explicit egress and returned 56,615 verified result bytes. Both executions used a read-only root, no capabilities or mounts, no host namespaces, 512 MiB memory, 500 millicpu, 64 pids, a 120-second timeout, and a 1 MiB output bound.

## Result and boundary

The generated capability extracted page-payload evidence for Base chain 8453, `SummerGovernorV2`, governor candidate `0x4cEeE1b6289624d381383C1Bb42B118d5f2c3274`, timelock candidate `0x447BF9d1485ABDc4C1778025DfdfbE8b894C3796`, and `stSUMR` voting-token candidate `0x7cC488F2681cFC2A5E8A00184bfA94ea6d520D1c`.

These remain page-exposed candidates, not on-chain verification. The agent explicitly reported that deployment identity, bytecode, proxy configuration, ownership, and control remain unclassified. The installation pointer stayed on M18, both live investigator AgentRuns remained pinned to M18, and only the selected DAO run received the generated successor World.
