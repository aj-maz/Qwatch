# M16 — Bounded manifest persistence

## Outcome

Qwatch now externalizes raw deployed bytecode from Manifest 1.3 instead of duplicating it from the durable facts artifact into the Convex projection. Each affected contract contains the exact facts-artifact JSON path, SHA-256 hash, and byte size needed to locate and verify its bytecode.

Assembly measures the compact manifest and report together before publication and enforces an 800 KiB budget. A future projection-growth regression therefore fails inside assembly with measured and allowed byte counts before it reaches Convex's opaque one MiB value rejection.

## Root cause

The failed run assembled 655 contract rows. The compact `contracts` array measured 1,032,330 bytes, of which 574,572 bytes were duplicated deployed bytecode. The complete Convex mutation value reached 1.06 MiB even though the same bytecode was already stored in `artifacts/facts/fact-tables.json`.

The original pretty manifest artifact was 1,220,674 bytes and the report was 81,094 bytes. Applying the new projection to that exact artifact reduced the manifest-plus-report mutation payload from 1,159,333 to 579,780 bytes without dropping a contract.

## Live recovery evidence

Run `js7dd4f6t7fphmgfxrxwcnfdq58ccagg` was retried from its failed assembly checkpoint only.

- Retry attempt: 5.
- Durable events: `Analysis run queued for retry`, `Starting assembly phase`, `Completed assembly phase`, and `DAO manifest and report are ready`.
- Final run status: `completed` at 100%.
- Persisted Manifest version: 1.3.0.
- Persisted Manifest document: 580,075 bytes including Convex metadata.
- Contracts retained: 655.
- Inline deployed-bytecode values: zero.
- Bytecode artifact references: 38.
- Integrity result: all 38 references resolved to the original facts artifact and matched both SHA-256 hash and byte size.

Browser verification confirmed the completed revision, 100% assembly activity state, ready event, report rendering, Manifest download control, Report download control, and no console warnings or errors.

## Verification

The complete `npm test` baseline passed:

- frontend TypeScript and Vite production build;
- migration/data/repair policy: 16 passed;
- Core Plane: 53 passed and four environment-specific PostgreSQL tests skipped;
- Agent API: 58 passed;
- DAO orchestrator: 51 passed, including two new persistence regressions;
- repository runner: seven passed;
- Fabric gateway: 11 passed; and
- Fabric, clean-bootstrap, production Compose, and rendered Compose validation.

The new regression constructs 655 contracts whose inline value exceeds one MiB, verifies the compact form is below 800 KiB, checks every path/hash/size tuple, and proves an over-budget projection fails locally with exact sizes.

## Repair-system note

The autonomous repair registry currently has a fully declared deployment adapter only for the repository runner. This failure occurred in orchestrator assembly, so it was durably surfaced by the new activity panel but was not eligible for automatic patch deployment. The checked-in fix is now live through the orchestrator's source-mounted runtime; registering the orchestrator as a protected autonomous-repair component remains a separate authority-expansion milestone.
