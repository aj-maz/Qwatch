# M14A — Repair-safe execution and checkpoints

## Outcome

The real manifest-assembly failure is now an early, repairable intake failure instead of a late corrupted manifest. Repository-runner child commands publish output only after stdout and stderr close, every resolved checkout must produce a full 40-character commit, and DAO intake validates all repository pins before starting model interpretation or downstream phases.

The compatibility dataset now exposes protected system-repair mutations. Repair lifecycle events can be appended without pretending a failed worker still owns a lease. After a tested repair deploys, `resumeAfterSystemRepair` resets the repaired phase and every dependent phase to pending, clears derived run fields when intake is affected, increments the attempt, queues the run, and preserves prior artifacts/events as history.

## Root cause closed

Node child-process `exit` can occur before stdio streams close. The repository runner resolved concurrent Git checkouts from its `exit` handler, so an otherwise successful `git rev-parse HEAD` could publish an empty string. The checkout for the observed primary repository remained valid at `de5a2d0fc17b9419a80751b8d22e3dd92e19e7f7`; only captured metadata was corrupted.

`createCommandRunner` now resolves on `close`. Its deterministic fixture emits `exit`, then delivers the SHA, then emits `close`, proving the collector cannot regress to early publication.

## Verification

- Repository runner: seven passed, including exit-before-close regression and HTTP/parity contracts.
- DAO orchestrator: 49 passed, including valid and invalid multi-repository pin contracts.
- Repair policy: two passed, covering dependency-aware checkpoint invalidation and stable failure-signature deduplication.
- Root TypeScript project references passed.
- Live Convex deployment is deferred to M14B integration, where the controller and endpoint arrive together.

## Next milestone

M14B adds the autonomous system-maintainer AgentRun, isolated clone, deterministic diff/test/review gates, Core/Fabric deployment, repair events, and automatic run resumption.
