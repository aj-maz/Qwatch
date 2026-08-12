# World activation operations

## Candidate and comparison Worlds

- Frozen comparison: `qwatch.world.legacy-wrapped@1`
- Previous active compatibility chain: `qwatch.world.m10.03-unchanged-react@1`
- Complete candidate: `qwatch.world.legacy-compatible@1`

Normal Core startup publishes the candidate and `kernel.world-activation@1` as staged records but never activates them. Activation is deliberately separate from process restart.

## Conformance gate

`buildM11ConformanceEnvelope` runs 13 exact deterministic comparison lanes and one model-output validity lane. The envelope must also contain passing named evidence for every one of the 32 Section 25 scenarios and passing failure, cancellation, restart, and recovery exercises.

The canonical report bytes are hashed and signed with an ephemeral Ed25519 key. Both the report and public verification material are stored as one immutable Core object. Staging rejects unsigned/tampered reports, missing scenarios, invalid model lineage, deterministic differences, incomplete readiness, or a projection watermark behind the source.

## Activation

Run inside the protected Core container:

~~~sh
node src/activate-m11.mjs
~~~

The command:

1. Confirms M10 is still the active predecessor.
2. Captures every nonterminal WorkflowRun and AgentRun World pin.
3. Creates and verifies the signed conformance envelope.
4. Stores the immutable report and readiness record.
5. Records source watermark `E` in `world.revision.ready`.
6. In one PostgreSQL transaction, obtains the scope activation lock, verifies the expected pointer, appends exactly one `world.revision.activated` event, and switches the pointer.
7. Marks the predecessor as accepting no new work while its pinned runs remain runnable.

Repeated invocation is read-only once the candidate is active. A concurrent activation loses the pointer CAS or duplicate-event race and the entire transaction rolls back.

Verify:

~~~sh
curl -fsS http://127.0.0.1:4500/health/ready
~~~

`worldRevisionId` must be `qwatch.world.legacy-compatible@1`. Inspect the activation event and its `activationSequence`; there must be exactly one activation event for that World.

## Existing runs and drain

WorkflowRuns already persist their immutable starting `world_revision_id`; AgentRuns do the same. The activation payload records every nonterminal pin discovered at cutover. No transition or child capability silently rebases it. New work resolves the active candidate. Old deployments may be stopped only after their pinned run list is terminal or explicitly checkpoint-rebased.

## Rollback

Run the audited rehearsal or use equivalent protected operator logic:

~~~sh
node src/rehearse-m11-rollback.mjs
~~~

Rollback compare-and-swaps the active pointer from M11 to M10 and declares catch-up from `E`. It never deletes events, objects, Worlds, datasets, images, or migrations. The rehearsal verifies the M10 pointer, immediately restores M11, and asserts that the journal count did not change. If an actual rollback remains in place, replay the prior compatibility projection from `E` before accepting new requests.

## Failure handling

- Invalid signature/evidence/readiness: do not stage; active M10 is untouched.
- Projection behind source: catch it up and stage again.
- CAS loss: inspect the active pointer; do not retry blindly.
- Candidate failure after activation: pointer rollback to M10, catch up from `E`, retain candidate records for diagnosis.
- Fabric unavailable: keep Core and router ready; model/build work waits or enters its declared recovery state.
