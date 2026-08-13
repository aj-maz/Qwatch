# M18A — Self-extension authority contract

## Outcome

Qwatch now has an executable authority envelope for agent-authored capabilities. Before generated source can reach Fabric, Core normalizes and hashes a typed request containing the capability gap, assumptions, limitations, schemas, source files, test command, original invocation, smoke assertions, and network policy.

The contract does not grant execution authority. It defines the only payload that the next milestone may build and run, making the runtime boundary independently testable and reviewable.

## Enforced boundary

- Extensions and aliases use reserved `qwatch.extension.*` and `ext_*` namespaces and cannot collide with an active catalog alias.
- The input schema must require the exact run ID used to create the extension.
- Input and output schemas use a bounded JSON-schema subset: no references, unions, recursive shapes, open objects, unbounded arrays, or unbounded strings.
- Source is restricted to safe relative paths, 40 files, 128 KiB per file, 64 KiB Dockerfiles, and 512 KiB total.
- Every request carries a bounded argument-vector test command and at least one smoke assertion.
- Initial arguments are limited to 64 KiB and reject secret-like field names and common credential encodings.
- Results are schema-validated and limited to 1 MiB before smoke assertions are evaluated.
- Network authority is explicit and limited to `none` or `egress`; omission means no network.
- Canonical normalization produces a deterministic SHA-256 request hash for later build, publication, and provenance receipts.

## Adversarial coverage

The focused suite proves deterministic normalization and successful independent smoke validation. It also rejects open schemas, remote `$ref` escape, missing run scope, path traversal, oversized source, missing tests, reserved aliases, malformed objectives, embedded credentials, and cross-run invocation.

## Verification

The complete Core Plane suite passed: 63 tests total, 59 passed, four PostgreSQL-dependent tests skipped, and zero failures. Five of those tests are the new self-extension contract suite.

## Next milestone

M18B will accept only this normalized contract, build and test its image through protected Core-to-Fabric authority, run it as a one-shot sandbox by immutable digest, and publish a supplied interface into an atomic run-local successor World.
