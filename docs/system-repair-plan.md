# Autonomous system repair plan

Status: complete — M14A and M14B verified

## Objective

Qwatch should respond to an implementation-caused workflow failure by diagnosing its own versioned source, constructing a candidate repair in an isolated workspace, proving it, deploying the repaired capability through Fabric, invalidating only affected checkpoints, and resuming the original run. A repair must remain attributable to AgentRun, test, build, deployment, and retry evidence.

This is not an infinite retry loop and not permission to mutate arbitrary external systems. The maintainer may propose changes to Qwatch capability code from an exact source-evidence packet; protected controllers retain patch application, testing, deployment, checkpoint, and installation authority.

## Authority contract

- A maintainer AgentRun receives exact bounded source bytes from a private workspace cloned from the mounted Qwatch source revision.
- Its proposed patch scope is an explicit list of repository-relative component paths.
- It returns a unified diff or proves that the checked-in source already fixes a stale runtime.
- It never receives Core, Convex, Fabric, runner, RPC, or ChatGPT credentials.
- The controller applies the diff and independently validates changed paths, regular-file shape, patch size, and tests.
- Runtime deployment traverses the authenticated Core → Fabric reconciler boundary.
- Repair retry invalidates the failed phase and every dependent checkpoint, never immutable events or prior artifacts.
- One failure signature receives a bounded number of repair attempts; repeated failure stops and remains visible.
- Installation-wide source promotion remains a distinct reviewed action. Runtime repair versions and evidence are retained even when not promoted to Git.

## M14A — Repair-safe execution and checkpoint primitives

- [x] Fix child-process output capture so repository commit SHAs cannot be lost between `exit` and stream closure.
- [x] Validate every repository pin at intake, before any expensive downstream phase.
- [x] Add a regression test that deterministically reproduces exit-before-close output delivery.
- [x] Add a protected mutation that invalidates one phase and all dependent checkpoints, queues a new attempt, and preserves historical evidence.
- [x] Add focused repository-runner and Convex contract tests.
- [x] Write an implementation report and commit the milestone.

## M14B — Autonomous maintainer loop

- [x] Add a Sol system-maintainer Agent Profile with isolated evidence/patch-proposal semantics.
- [x] Mount credential-free Qwatch source in the Agent API image and allocate a dedicated repair workspace volume.
- [x] Classify internal failures, deduplicate signatures, and bound attempts.
- [x] Clone a private workspace, let the maintainer diagnose/propose a patch, and apply and validate its diff independently.
- [x] Run deterministic component tests and an independent review AgentRun.
- [x] Build and deploy the candidate capability through Core/Fabric without exposing credentials to the model.
- [x] Record repair lifecycle events, invalidate affected checkpoints, and resume the original run.
- [x] Prove the real manifest-assembly failure can recover from its poisoned intake checkpoint with 14 full commit pins.
- [x] Run focused suites and the full Qwatch baseline.
- [x] Update public docs and write an implementation report.
- [x] Observe the resumed run cross the repaired intake boundary with immutable pins and commit the milestone.

## Acceptance scenario

Given the observed run `js7dd4f6t7fphmgfxrxwcnfdq58ccagg`, where concurrent repository intake checked out valid commits but persisted empty commit strings:

1. the repair controller identifies an internal repository-runner defect;
2. a maintainer AgentRun can inspect the source and failure evidence in an isolated clone;
3. the deterministic regression suite proves output is collected on stream closure;
4. Core deploys the tested repository-runner candidate through Fabric;
5. intake and every dependent phase are reset without deleting prior evidence;
6. the run resumes with 40-character commit pins and advances beyond the repaired intake boundary, so assembly cannot receive the previously poisoned commit metadata; and
7. a repeated repair failure stops after the configured bound.

Terminal completion of the full DAO investigation is monitored separately from this component-repair gate. Later graph, RPC, model, or domain failures are distinct evidence and must be classified on their own rather than being silently attributed to repository intake.
