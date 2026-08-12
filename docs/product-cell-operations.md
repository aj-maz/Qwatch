# Manifest, dashboard, learning, and conversation operations

M9C activates `qwatch.world.m9c.23-conversation-thread-recovery@1`. Its 23 direct-parent revisions each add one `@2` capability while retaining final M9B as the family rollback target.

## Manifest artifacts

Manifest assembly validates version 1.3.0, full repository commits, unique contract/function/role IDs, addresses, verification states, holder arrays, and every confidence/basis or monitoring fact reference. Monitoring emits the exact RoleGranted, RoleRevoked, OwnershipTransferred, and Upgraded topics plus unique privileged selectors. Manifest, diff, and Markdown report bytes receive independent SHA-256 hashes and media types.

DAO promotion is revision-monotonic. A late older manifest remains addressable by publication ID but cannot replace the current projection. Rebuild the current pointer solely from completed append-only publication records.

## Dashboard and administrator state

Dashboard specs must match `qwatch-dashboard-v1` and `qwatch-dashboard-catalog-v1`, the five registered components/datasets, compatible layouts/targets/interactions, and at most eight input requests. Regeneration appends a version; `getForRun` projects the latest and hydrates dataset rows with feedback, open requests, learning proposals, approved active learnings, and observed blocks.

Feedback validates one of the seven immutable schemas, target kind, allowed fields, and known evidence references before append. A linked open request becomes answered atomically. Requests may otherwise be dismissed or expire. Six feedback types can create pending learning proposals; acknowledge does not. Only approval creates active DAO memory/policy/identity/playbook/preference state. Rejection preserves the proposal without activation.

## Conversations

Conversations retain scope and list newest 50; messages retain the newest 100 in chronological order. A user message is appended before model work and remains if the model fails. Continuity caps durable summary at 8,000 characters, recent content near 20,000, and one message at 4,000.

At eight successful turns by default, compaction stores a bounded summary, advances thread epoch, clears the old thread, and resets the counter. A missing/exhausted thread may be replaced exactly once per epoch; a second recovery attempt is rejected.

## Verification and rollback

Run the manifest and product cell tests plus retained Agent API/DAO suites. Rebuild projections in tests and compare exact outputs. Run `npm run test:baseline` before activation. Roll back one cell to its direct parent or the family to `qwatch.world.m9b.tool.knowledge-graph-query@1`; never delete product events, artifacts, proposals, messages, Worlds, or catalog versions.
