# Evidence-scored contract-surface discovery plan

Status: complete — M17B verified and active

## Problem

Repository intake currently treats every address-shaped value as a deployment claim. The completed “Let’s Get HAI” run demonstrates why that is useful for recall but unsafe as a final answer: extraction retained 655 candidates, only 46 had a chain identifier, 37 resolved to runtime code, and 29 matched repository source fully or partially. An agent must not present all 655 as DAO contracts, or infer DAO ownership merely because bytecode exists.

## Design

Contract discovery remains a two-layer capability:

1. Deterministic adjudication converts noisy address sightings into bounded, evidence-scored claims. It distinguishes confirmed source/deployment correspondence from probable, contextual, unresolved, and rejected candidates. Ownership remains explicitly unclassified until governance, proxy-admin, role, or other control evidence supports it.
2. A public World tool lets the main agent and child agents invoke that adjudication on any run, filter the result, inspect acceptance reasons, and repeat discovery when repository or chain evidence changes. Future manifests carry the same compact contract surface so dashboard and chat consumers share one interpretation.

Raw bytecode and bulk rejected candidates remain in immutable phase artifacts. The result contains hashes, references, and compact evidence—not duplicated bytecode.

## M17A — Deterministic contract adjudication

- [x] Add a pure contract-surface builder with documented dispositions and confidence rules.
- [x] Preserve repository, chain, runtime-code, source-match, and proxy evidence without claiming ownership.
- [x] Bound and deterministically order the returned claims; aggregate chain-unknown noise instead of returning hundreds of unusable rows.
- [x] Add fixtures for canonical deployment registries, config references, documentation references, missing RPC, missing bytecode, and mismatched source.
- [x] Verify the exact 655-candidate shape reduces to a small reviewable surface.
- [x] Write the M17A implementation report and commit the milestone.

## M17B — Agent-callable discovery capability

- [x] Publish `contract_surface_discover` in the immutable tool catalog and a successor World revision.
- [x] Execute the capability against existing run artifacts with disposition, confidence, and result-count filters.
- [x] Include the compact contract surface in assembly output without exceeding the manifest persistence budget.
- [x] Teach the investigation policy when to invoke discovery and how to communicate its ownership boundary.
- [x] Add gateway, orchestrator, assembly, and agent-policy tests.
- [x] Activate the successor World and verify discovery against the completed 655-candidate run.
- [x] Run the complete Qwatch baseline, write the M17B implementation report, and commit the milestone.

## Acceptance

1. The agent can invoke one named tool to find contract candidates for a run and receive traceable evidence for every returned claim.
2. Chain-unknown address strings do not flood the answer; their counts and rejection reasons remain visible.
3. A `confirmed` claim requires runtime code plus source/deployment correspondence. Weaker evidence receives a weaker disposition.
4. Every claim reports DAO ownership as unclassified unless separate control evidence proves it.
5. No tool or manifest result duplicates deployed bytecode or exceeds the established persistence budget.
6. The capability works for the existing completed run and for future runs without adding a database-specific dependency.
