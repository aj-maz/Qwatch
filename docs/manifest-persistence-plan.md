# Bounded manifest persistence plan

Status: complete — M16 verified

## Failure

Run `js7dd4f6t7fphmgfxrxwcnfdq58ccagg` completed assembly artifact generation, then Convex rejected the manifest publication document at 1.06 MiB. The pretty JSON manifest is 1,220,674 bytes; its 655 `contracts` entries account for 1,032,330 compact bytes, including 574,572 bytes of deployed bytecode that already exists in `artifacts/facts/fact-tables.json`.

## Design

Manifest 1.3 remains the readable index and security handoff, while raw evidence remains in immutable phase artifacts. Contract bytecode must be represented by a path, hash, and byte size rather than duplicated inline. The projection sent to Convex receives a conservative preflight budget below the platform's one MiB value limit so future growth fails locally with a precise classification instead of an opaque database exception.

No evidence is truncated or discarded: the exact deployed bytecode remains in the facts artifact, and every manifest contract points to its JSON location with an integrity hash.

## M16 — Externalize raw contract bytecode

- [x] Add a deterministic contract-evidence reference helper.
- [x] Remove inline `deployedBytecode` from assembled manifests and add path/hash/size metadata.
- [x] Enforce a conservative manifest-plus-report persistence budget before publication.
- [x] Add a regression fixture that exceeds one MiB before externalization and remains below budget afterward.
- [x] Run the focused orchestrator suite and complete Qwatch baseline.
- [x] Retry the failed run from its assembly checkpoint and verify manifest/run completion.
- [x] Write the implementation report and commit the milestone.

## Acceptance

1. The 655-contract run completes without Convex's value-size error.
2. Its manifest contains no inline deployed bytecode.
3. Every prior bytecode value is recoverable from the referenced facts artifact and matches the recorded hash and byte size.
4. Existing dashboard, chat, report, diff, download, and manifest validation behavior continues to use the compact manifest.
5. A future oversized projection fails before the Convex mutation with exact measured and allowed byte counts.
