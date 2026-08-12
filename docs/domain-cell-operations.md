# RPC, chain, contract, and governance cell operations

M9A activates `qwatch.world.m9a.tool.05-governance-proposal-read@1`. Its ancestry contains thirteen domain-cell revisions followed by five progressive investigator-tool catalog revisions. Every domain revision adds one candidate binding; every tool revision changes one alias and its matching World binding.

## Versions and rollback

M5 already published the compatibility implementations at `@1`. M9A therefore publishes all extracted candidates at immutable `@2`; it never edits the adapter records. The five externally visible cutovers are, in order, `rpc_provider_status`, `rpc_provider_register`, `rpc_provider_register_public`, `rpc_provider_forget`, and `governance_proposal_read`.

To roll back one alias, compare-and-swap the active installation pointer to that World's direct parent. Existing AgentRuns remain pinned to the World where they started. To roll back the complete family, point to `qwatch.world.scheduler@1`. Do not delete any M9A World, catalog version, resource provenance, or conformance object.

## RPC safety

Only these methods are accepted: `eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber`, `eth_getBlockByHash`, `eth_getCode`, `eth_getStorageAt`, `eth_call`, `eth_getLogs`, `eth_getTransactionByHash`, and `eth_getTransactionReceipt`.

Private endpoints enter through an opaque secret or bounded fallback field and are returned only as credential-free provider descriptions. Public registration requires HTTPS, rejects credentials/query strings/secret-like path segments and private or loopback DNS destinations, validates the reported chain/head, and records the documentation URL. Discovery tries at most three supplied official-document candidates and stops on the first valid provider. Forgetting removes usable endpoint material but retains sanitized historical provenance.

## Deterministic evidence

Chain snapshots pin chain ID, block number, block hash, and sanitized provider identity. Runtime resolution reads code and EIP-1967 implementation/admin/beacon state at that exact block. Timelock and permission replay use 100,000-block chunks and reject more than 25,000 logs. Individual resolution/crawl/replay failures become explicit warnings and partial records rather than discarding other evidence.

Bytecode matching distinguishes full, metadata-stripped partial, mismatch, and no-source evidence while recovering immutable/library regions. Sourcify lookup tries full then partial official metadata, caps response bytes at 2 MiB, and preserves compiler settings separately. Tally URLs are exact and bounded; executable calls are independently checked through the read-only RPC cell.

## Verification

Run `npm --prefix dao-orchestrator test` for deterministic fixtures, allowlist/redaction, partial-warning, bytecode, Sourcify, permission, and Tally behavior. Run `node --test core-plane/test/bootstrap-m9a-domain-cells.test.mjs` for one-binding ancestry, progressive catalogs, idempotence, and compare-and-swap rollback. The full retained gate is `npm run test:baseline`.
