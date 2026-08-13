# M14B — Autonomous system repair

## Outcome

Qwatch now responds to a recognized internal workflow defect with a bounded, auditable repair loop. A Sol system-maintainer AgentRun diagnoses exact source evidence and may return a unified-diff candidate; a deterministic controller applies and validates the candidate in a disposable clone, runs the registered component suite, obtains a fresh integration-reviewer decision, deploys only through authenticated Core → Fabric reconciliation, invalidates the poisoned checkpoint suffix, and resumes the original run.

The model receives no shell authority, World tools, live web search, service tokens, RPC providers, deployment authority, or checkpoint mutation. Patch scope, regular-file shape, symlink rejection, file/line budget, deterministic tests, independent review, deployment, and resume are enforced outside the model.

## Live acceptance evidence

The observed failed run `js7dd4f6t7fphmgfxrxwcnfdq58ccagg` was repaired in place.

- Failure: `Manifest validation failed: run.repo.commit must be a full Git commit` at assembly.
- Component/from phase: `repository-runner` / `intake`.
- Successful repair: `repair-4f71ff90-98b2-4fcf-aa06-4ca96a02c334`.
- Strategy: `evidence-packet-v3`.
- Builder AgentRun: `agent-run-220f04d5-74de-4cc5-b3b6-e598af87602a`.
- Reviewer AgentRun: `agent-run-7949ece9-9146-4ea9-a157-99b9d1f1889e`.
- Candidate disposition: `source-reported-fixed`; the checked-in close-event fix was newer than the deployed runner.
- Deployment evidence: `sha256:4c4c0360eae9204c582ad494327426033ef617e8dadcdbcd89d5c0cd6ce8b1ba`.
- Active World: `qwatch.world.parity-complete@1`.
- Reset: intake, graph, extraction, resolution, matching, facts, interpretation, and assembly; historical events/artifacts retained.
- Resume proof: intake completed on the new attempt, primary commit became `de5a2d0fc17b9419a80751b8d22e3dd92e19e7f7`, all 14 repository sources had full 40-character commit pins, and the run advanced to graph.

The full DAO investigation remains a separately monitored long-running workflow after crossing the repaired boundary. Its later outcome is not used to hide or relabel unrelated graph, RPC, model, or domain failures as repository-runner defects.

Failed candidate reviews were retained as evidence. The initial direct-write strategy failed closed when the container denied Bubblewrap namespaces. A proposal-only strategy then failed independent review because the reviewer could not inspect source through that sandbox. The final evidence-packet strategy supplied exact bounded source bytes to both AgentRuns while the controller retained command execution. Repair signatures include the strategy revision, so a fixed executor receives a fresh bounded budget without erasing earlier attempts.

## Implementation

- `agent-api/src/system-repair.mjs` registers repairable components, classifies failures, creates private workspaces, coordinates AgentRuns, validates/apply patches, runs tests, deploys, and resumes.
- `agent-api/src/codex-app-server.mjs` adds isolated proposal/read semantics and denies World tools and web search.
- `convex/daoRuns.ts` atomically deduplicates repair admission, records lifecycle events, and invalidates dependent checkpoints.
- `dao-orchestrator/src/server.mjs` requests repair only after the required failure is durably persisted.
- `fabric-gateway/src/fabric-controller.mjs` includes immutable image identity in reconciliation so rebuilding the protected tag recreates the runner.
- The Agent API image contains a credential-free source snapshot; `repair-work` is a dedicated recoverable volume in development and production.
- The public handbook explains the authority contract and operator-visible event sequence.

## Verification

- Full `npm test` baseline passed:
  - migration/data/repair policy: 16 passed;
  - Core Plane: 52 passed, 4 environment-specific PostgreSQL tests skipped;
  - Agent API: 57 passed;
  - DAO orchestrator: 49 passed;
  - repository runner: 7 passed;
  - Fabric gateway: 11 passed;
  - frontend build, Fabric/clean-bootstrap/production Compose validators, and rendered Compose validation passed.
- Docs content, typecheck, and production build passed for 37 pages.
- Focused regression proves command output is collected on `close`, even when `exit` occurs before delayed stdout.
- Live candidate build/reconcile, AgentRun review, deployment evidence, checkpoint invalidation, and repaired intake pins were verified from durable records.

## Known limits

- The registered adapter currently covers the repository runner. Each additional component needs explicit source evidence paths, patch scope, test command, deployment inputs, and earliest affected phase.
- Repair is for classified implementation defects, not bad user input, external-provider outages, new credentials, arbitrary infrastructure, or authorization policy.
- A failure/strategy signature receives at most two attempts and one matching repair may be in flight.
- Runtime deployment does not permanently promote candidate source into Git. Installation-wide source release remains reviewed and explicit.

## Rollback

Set `QWATCH_SYSTEM_REPAIR_ENABLED=false` to stop new automatic requests. Reconcile the retained prior repository-runner image through the protected Core/Fabric path, then explicitly retry affected runs. Do not delete repair events, AgentRuns, deployment objects, historical artifacts, or the repair workspace volume until evidence retention policy allows it.
