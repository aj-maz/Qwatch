# Autonomous system repair plan

Status: in progress — M14A complete

## Objective

Qwatch should respond to an implementation-caused workflow failure by diagnosing its own versioned source, constructing a candidate repair in an isolated workspace, proving it, deploying the repaired capability through Fabric, invalidating only affected checkpoints, and resuming the original run. A repair must remain attributable to AgentRun, test, build, deployment, and retry evidence.

This is not an infinite retry loop and not permission to mutate arbitrary external systems. The maintainer may change Qwatch capability code inside an isolated clone; protected controllers retain deployment, checkpoint, and installation authority.

## Authority contract

- A maintainer AgentRun receives a private workspace cloned from the mounted Qwatch source revision.
- Its write scope is an explicit list of repository-relative component paths.
- It may inspect the complete Qwatch source and run local tests without approval prompts.
- It never receives Core, Convex, Fabric, runner, RPC, or ChatGPT credentials.
- The controller independently validates changed paths, patch size, and tests.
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

- [ ] Add a Sol system-maintainer Agent Profile with isolated-write workspace semantics.
- [ ] Mount Qwatch source read-only and allocate a dedicated repair workspace volume.
- [ ] Classify internal failures, deduplicate signatures, and bound attempts.
- [ ] Clone a private workspace, let the maintainer diagnose/patch/test, and validate its diff independently.
- [ ] Run deterministic component tests and an independent review AgentRun.
- [ ] Build and deploy the candidate capability through Core/Fabric without exposing credentials to the model.
- [ ] Record repair lifecycle events, invalidate affected checkpoints, and resume the original run.
- [ ] Prove the real manifest-assembly failure can recover from its poisoned intake checkpoint.
- [ ] Run focused suites and the full Qwatch baseline.
- [ ] Update public docs, write an implementation report, and commit the milestone.

## Acceptance scenario

Given the observed run `js7dd4f6t7fphmgfxrxwcnfdq58ccagg`, where concurrent repository intake checked out valid commits but persisted empty commit strings:

1. the repair controller identifies an internal repository-runner defect;
2. a maintainer AgentRun can inspect the source and failure evidence in an isolated clone;
3. the deterministic regression suite proves output is collected on stream closure;
4. Core deploys the tested repository-runner candidate through Fabric;
5. intake and every dependent phase are reset without deleting prior evidence;
6. the run resumes with 40-character commit pins and manifest assembly succeeds; and
7. a repeated repair failure stops after the configured bound.
