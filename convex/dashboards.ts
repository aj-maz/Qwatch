import { v } from "convex/values";

import { mutation, query } from "./_generated/server";

declare const process: { env: Record<string, string | undefined> };

function requireServiceToken(token: string) {
  const expected = process.env.DAO_SERVICE_TOKEN;
  if (!expected || token !== expected) throw new Error("Unauthorized dashboard service request");
}

function limited<T>(values: T[], rawLimit: unknown, fallback = 50) {
  const limit = typeof rawLimit === "number" && Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(100, Math.floor(rawLimit)))
    : fallback;
  return values.slice(0, limit);
}

function changeId(change: any, index: number) {
  return [change.kind, change.id, change.roleId, change.address, index].filter((entry) => entry !== undefined && entry !== null).join(":");
}

function priorityForChange(kind: string) {
  if (["implementation_changed", "role_holder_added"].includes(kind)) return "critical";
  if (["contract_added", "contract_removed", "role_holder_removed"].includes(kind)) return "high";
  return "medium";
}

function readable(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function sourceLabel(contract: any) {
  return readable(contract.sourceHint, readable(contract.repoUrl, "No repository source was recorded"));
}

function isConfiguredOperatorAddress(contract: any) {
  const name = readable(contract.contractName, "").toUpperCase();
  return ["ETH_FROM", "TX_FROM", "TRANSACTION_FROM", "DEPLOYER", "DEPLOYER_ADDRESS"].includes(name)
    || /(?:^|_)(?:SENDER|OPERATOR)_ADDRESS$/.test(name);
}

function configurationEnvironment(contract: any) {
  const source = sourceLabel(contract).toLowerCase();
  if (/kovan|goerli|sepolia|testchain|testnet|localhost|local[-_/ ]?chain/.test(source)) return "test_or_historical";
  if (/mainnet|production|prod[-_/ ]/.test(source)) return "production_claim";
  return "unknown";
}

function isExternalInfrastructure(contract: any) {
  const name = readable(contract.contractName, "").toUpperCase();
  return /^(?:WETH\d*|MULTICALL\d*|UNISWAP_(?:FACTORY|ROUTER)|CHAINLINK_|SAFE_(?:PROXY_FACTORY|MULTISEND))$/.test(name);
}

function isDocumentationExample(contract: any) {
  const source = sourceLabel(contract).toLowerCase();
  const address = readable(contract.address, "").toLowerCase();
  return (!readable(contract.contractName, "") && /readme|docs?\//.test(source))
    || /abcdef123|deadbeef|000000000000000000000000000000000000000[1-9]$/.test(address);
}

function registrySource(contract: any) {
  const hint = readable(contract.sourceHint, "");
  const separator = hint.lastIndexOf(":");
  return separator > 0 ? hint.slice(0, separator) : readable(contract.repoUrl, "Unresolved deployment registry");
}

function registryName(source: string) {
  const path = source.includes(":") ? source.slice(source.indexOf(":") + 1) : source;
  return path.split("/").at(-1) ?? path;
}

function humanName(contract: any) {
  return readable(contract.contractName, readable(contract.address, "unnamed entry"))
    .replaceAll("_", " ")
    .replace(/\bGeb\b/gi, "GEB")
    .replace(/\bEth\b/gi, "ETH");
}

function verificationEligible(contract: any) {
  return Number.isInteger(contract.chainId)
    && contract.status === "resolved"
    && !isConfiguredOperatorAddress(contract)
    && !isExternalInfrastructure(contract)
    && !isDocumentationExample(contract)
    && configurationEnvironment(contract) !== "test_or_historical";
}

function verificationDecisionContext(contract: any) {
  const name = readable(contract.contractName, readable(contract.address, "unnamed address"));
  const address = readable(contract.address, "Unknown address");
  const source = sourceLabel(contract);
  const chain = Number.isInteger(contract.chainId) ? `Chain ${contract.chainId}` : "Chain not established";
  const match = readable(contract.verification?.match, "unknown");
  const rung = readable(contract.verification?.rung, "not recorded");
  const operatorAddress = isConfiguredOperatorAddress(contract);
  const environment = configurationEnvironment(contract);

  if (isDocumentationExample(contract)) {
    return {
      category: "Documentation example",
      whatHappened: "Qwatch extracted an address-shaped value from documentation, but found no structured deployment name, chain, or on-chain evidence supporting it as a real DAO deployment.",
      whyItMatters: "Documentation examples should remain provenance context and must not be presented as production security decisions.",
      decisionQuestion: "No administrator decision is required unless this value is known to represent a real deployment.",
      recommendedNextStep: "Leave this as low-priority context and exclude it from production verification coverage.",
      evidence: [
        { label: "Address-shaped value", value: address, mono: true },
        { label: "Documentation source", value: source, mono: true },
      ],
    };
  }

  if (environment === "test_or_historical") {
    return {
      category: "Historical or test configuration",
      whatHappened: `Qwatch found ${name} in a repository path labelled as testnet, retired-network, or local-test configuration. It is not evidence of a current production deployment.`,
      whyItMatters: "Historical addresses are useful provenance, but mixing them into the production queue creates false urgency and distorts verification coverage.",
      decisionQuestion: "No production decision is required unless this configuration is still operationally relevant to the DAO.",
      recommendedNextStep: "Leave this as low-priority context. Only promote it if the DAO still operates this environment and can provide its current chain and purpose.",
      evidence: [
        { label: "Configured name", value: name },
        { label: "Address", value: address, mono: true },
        { label: "Repository evidence", value: source, mono: true },
      ],
    };
  }

  if (isExternalInfrastructure(contract)) {
    return {
      category: "External dependency",
      whatHappened: `Qwatch found ${name} as a configured external-infrastructure address. The repository entry alone does not establish that the DAO owns or governs it.`,
      whyItMatters: "External dependencies can matter to protocol operation, but their source verification should not be presented as an internal DAO contract decision without evidence of DAO control.",
      decisionQuestion: "No DAO-control decision is required unless this address is customized, governed by the DAO, or critical to a current production integration.",
      recommendedNextStep: "Keep it as low-priority dependency context. Promote it only with evidence that the DAO controls or relies on this exact production address.",
      evidence: [
        { label: "Dependency", value: name },
        { label: "Address", value: address, mono: true },
        { label: "Repository evidence", value: source, mono: true },
        { label: "On-chain resolution", value: chain },
      ],
    };
  }

  if (operatorAddress) {
    return {
      category: "Configuration identity",
      whatHappened: `Qwatch found ${name} as a configured transaction-sender or operator address in repository data. It did not establish a chain or contract bytecode for this entry.`,
      whyItMatters: "This may identify an operational wallet whose purpose and controller should be documented. A source-code match is not expected if it is an externally owned account.",
      decisionQuestion: "Is this address still used in production, and if so, what does it operate and who controls it?",
      recommendedNextStep: "If it is a retired or test-only value, resolve it with the config or deployment evidence. If it is active, record its operational purpose and control evidence; do not treat this card as proof of a vulnerability.",
      evidence: [
        { label: "Configured name", value: name },
        { label: "Address", value: address, mono: true },
        { label: "Repository evidence", value: source, mono: true },
        { label: "On-chain resolution", value: chain },
      ],
    };
  }

  if (contract.status === "chain_unknown" || !Number.isInteger(contract.chainId)) {
    return {
      category: "Deployment scope",
      whatHappened: `Qwatch found an address claim for ${name} in repository data, but could not establish which chain it belongs to. No on-chain bytecode comparison was possible.`,
      whyItMatters: "If this is a current DAO deployment, authority, upgradeability, and source verification may be missing from the baseline. If it is test, retired, or third-party infrastructure, it should not drive DAO action.",
      decisionQuestion: "Is this an in-scope production deployment? If yes, which chain and repository source should Qwatch use?",
      recommendedNextStep: "Confirm the chain and deployment role, or resolve the item with evidence that the address is test-only, retired, or outside DAO control.",
      evidence: [
        { label: "Claimed name", value: name },
        { label: "Address", value: address, mono: true },
        { label: "Repository evidence", value: source, mono: true },
        { label: "Resolution status", value: readable(contract.status, "unknown") },
      ],
    };
  }

  if (match === "mismatch") {
    return {
      category: "Bytecode mismatch",
      whatHappened: `Qwatch retrieved deployed code for ${name}, but it did not match the artifacts compiled from the pinned repositories.`,
      whyItMatters: "The reviewed repository may not describe the code controlling this address, so source-level security and authority conclusions are not reliable for it.",
      decisionQuestion: "Is the deployed code expected for this address, and where is its exact source and deployment revision?",
      recommendedNextStep: "Provide the authoritative source/deployment commit or an approved explanation for the difference before relying on this contract's analysis.",
      evidence: [
        { label: "Contract", value: name },
        { label: "Address", value: address, mono: true },
        { label: "Chain", value: chain },
        { label: "Verification", value: `${rung} / ${match}` },
        { label: "Repository evidence", value: source, mono: true },
      ],
    };
  }

  return {
    category: "Source verification",
    whatHappened: `Qwatch identified ${name} on ${chain.toLowerCase()}, but did not obtain a full match between its deployed runtime and the pinned repository source.`,
    whyItMatters: "Without a full source match, Qwatch cannot prove that repository-level behavior and permissions describe the deployed contract exactly.",
    decisionQuestion: "Is the pinned repository and revision authoritative for this deployment, or is additional verified source required?",
    recommendedNextStep: "Confirm the authoritative source/deployment revision. Treat this as an evidence gap—not a confirmed vulnerability—until the runtime can be reproduced.",
    evidence: [
      { label: "Contract", value: name },
      { label: "Address", value: address, mono: true },
      { label: "Chain", value: chain },
      { label: "Verification", value: `${rung} / ${match}` },
      { label: "Repository evidence", value: source, mono: true },
    ],
  };
}

function attentionItems(details: any, feedback: any[]) {
  const manifest = details.manifest?.manifest;
  if (!manifest) return [];
  const items: any[] = [];
  for (const [index, change] of (manifest.previous_manifest_diff?.changes ?? []).entries()) {
    const targetId = `change:${changeId(change, index)}`;
    items.push({
      id: targetId,
      targetKind: "attention_item",
      targetId,
      kind: change.kind,
      title: String(change.kind ?? "Material change").replaceAll("_", " "),
      summary: change.id ?? change.roleId ?? change.address ?? "A material manifest change was detected.",
      priority: priorityForChange(change.kind),
      confidence: 1,
      state: "open",
      evidenceRefs: ["manifest.previous_manifest_diff"],
      details: change,
      decisionContext: {
        category: "Baseline change",
        whatHappened: `Qwatch detected ${String(change.kind ?? "a material change").replaceAll("_", " ")} for ${change.id ?? change.roleId ?? change.address ?? "an unresolved subject"} compared with the previous compatible baseline.`,
        whyItMatters: "Unexpected contract or authority changes can alter upgrade control, permissions, or the code the DAO relies on.",
        decisionQuestion: "Was this change expected and authorized for this baseline?",
        recommendedNextStep: "Compare it with the relevant proposal, deployment, or approval record before classifying or resolving it.",
        evidence: [{ label: "Manifest evidence", value: "manifest.previous_manifest_diff", mono: true }],
      },
    });
  }
  for (const [index, power] of (manifest.governance_surface?.orphaned_powers ?? []).entries()) {
    const targetId = `authority:${power.role}:${power.holder}:${index}`;
    items.push({
      id: targetId,
      targetKind: "attention_item",
      targetId,
      kind: "external_authority",
      title: "Authority outside discovered governance",
      summary: `${power.role} is held by ${power.holder}. ${power.note ?? ""}`.trim(),
      priority: "high",
      confidence: 0.95,
      state: "open",
      evidenceRefs: [power.role, power.holder],
      details: power,
      decisionContext: {
        category: "Governance authority",
        whatHappened: `${power.holder} holds ${power.role}, and Qwatch did not connect that authority to discovered governance or a timelock.`,
        whyItMatters: "A holder outside the known governance path may be able to exercise privileged protocol control without the expected review or delay.",
        decisionQuestion: "Who controls this holder, why does it retain this role, and is that arrangement approved?",
        recommendedNextStep: "Identify the holder and link the current governance, multisig, or operational approval evidence.",
        evidence: [
          { label: "Role", value: readable(power.role, "Unknown role") },
          { label: "Holder", value: readable(power.holder, "Unknown holder"), mono: true },
        ],
      },
    });
  }
  const scopeGroups = new Map<string, any[]>();
  const matchGroups = new Map<string, any[]>();
  for (const contract of manifest.contracts ?? []) {
    if (
      contract.verification?.match !== "full_match"
      && contract.status === "chain_unknown"
      && configurationEnvironment(contract) === "production_claim"
      && !isConfiguredOperatorAddress(contract)
      && !isExternalInfrastructure(contract)
    ) {
      const source = registrySource(contract);
      const group = scopeGroups.get(source) ?? [];
      group.push(contract);
      scopeGroups.set(source, group);
    }
    if (contract.verification?.match !== "full_match" && verificationEligible(contract)) {
      const key = [contract.chainId, readable(contract.repoUrl, "unmapped repository")].join("|");
      const group = matchGroups.get(key) ?? [];
      group.push(contract);
      matchGroups.set(key, group);
    }
  }
  const groupedContractIds = new Set([
    ...[...scopeGroups.values()].flatMap((contracts) => contracts.map((contract) => contract.id)),
    ...[...matchGroups.values()].filter((contracts) => contracts.length >= 3).flatMap((contracts) => contracts.map((contract) => contract.id)),
  ]);

  for (const contract of manifest.contracts ?? []) {
    if (contract.verification?.match === "full_match") continue;
    if (groupedContractIds.has(contract.id)) continue;
    const targetId = `verification:${contract.id}`;
    const operatorAddress = isConfiguredOperatorAddress(contract);
    const environment = configurationEnvironment(contract);
    const externalInfrastructure = isExternalInfrastructure(contract);
    const documentationExample = isDocumentationExample(contract);
    const context = verificationDecisionContext(contract);
    items.push({
      id: targetId,
      targetKind: "attention_item",
      targetId,
      kind: "verification_gap",
      title: documentationExample
        ? "Documentation example address"
        : environment === "test_or_historical"
        ? `Historical/test address: ${contract.contractName ?? contract.address}`
        : externalInfrastructure
          ? `External dependency: ${contract.contractName ?? contract.address}`
          : operatorAddress
            ? `Unresolved operator address: ${contract.contractName ?? contract.address}`
            : `Unverified deployment: ${contract.contractName ?? contract.address}`,
      summary: context.whatHappened,
      priority: contract.verification?.match === "mismatch"
        ? "high"
        : operatorAddress || environment === "test_or_historical" || externalInfrastructure || documentationExample
          ? "low"
          : "medium",
      confidence: 1,
      state: "open",
      evidenceRefs: [contract.id],
      details: {
        contractId: contract.id,
        address: contract.address,
        chainId: contract.chainId,
        sourceHint: contract.sourceHint,
        repoUrl: contract.repoUrl,
        status: contract.status,
        verification: contract.verification,
      },
      decisionContext: context,
    });
  }
  for (const [source, contracts] of scopeGroups) {
    const sample = contracts.slice(0, 5);
    const targetId = `verification-scope:${source}`;
    const label = registryName(source);
    items.push({
      id: targetId,
      targetKind: "attention_item",
      targetId,
      kind: "deployment_scope_gap",
      title: `Confirm production deployment registry: ${label}`,
      summary: `Qwatch found ${contracts.length} address claims in a registry labelled for production, but the entries were not assigned a chain and could not be checked on-chain.`,
      priority: "medium",
      confidence: 1,
      state: "open",
      evidenceRefs: [source, ...sample.map((contract) => contract.id)],
      details: { source, contractIds: contracts.map((contract) => contract.id) },
      decisionContext: {
        category: "Deployment registry scope",
        whatHappened: `Qwatch extracted ${contracts.length} address claims from ${label}, whose path indicates a production registry. Their individual chain IDs remained unresolved, so bytecode, authority, and source matching did not run for them.`,
        whyItMatters: "This is one shared evidence problem, not dozens of separate contract findings. Until the registry's chain and currency are established, the baseline may omit production authority and upgrade risks.",
        decisionQuestion: `Is ${label} still an authoritative production registry? If yes, should its entries be resolved on Ethereum mainnet; if not, what registry supersedes it?`,
        recommendedNextStep: "Confirm the registry once, then run a successor baseline with the correct chain/provider mapping. Do not review each contained address separately.",
        evidence: [
          { label: "Repository registry", value: source, mono: true },
          { label: "Unresolved claims", value: String(contracts.length) },
          { label: "Sample entries", value: sample.map((contract) => `${readable(contract.contractName, "unnamed")} (${readable(contract.address, "unknown address")})`).join(", "), mono: true },
        ],
      },
    });
  }
  for (const [key, contracts] of matchGroups) {
    if (contracts.length < 3) continue;
    const [chainId, repoUrl] = key.split("|");
    const sample = contracts.slice(0, 6);
    const targetId = `verification-match:${key}`;
    const resultCounts = new Map<string, number>();
    for (const contract of contracts) {
      const result = `${readable(contract.verification?.rung, "unknown").replaceAll("_", " ")} / ${readable(contract.verification?.match, "unknown").replaceAll("_", " ")}`;
      resultCounts.set(result, (resultCounts.get(result) ?? 0) + 1);
    }
    const resultSummary = [...resultCounts].map(([result, count]) => `${count} ${result}`).join("; ");
    const hasMismatch = contracts.some((contract) => contract.verification?.match === "mismatch");
    items.push({
      id: targetId,
      targetKind: "attention_item",
      targetId,
      kind: "verification_group_gap",
      title: `Confirm source for ${contracts.length} deployed contracts on chain ${chainId}`,
      summary: `${contracts.length} deployed contracts share the same unresolved source-verification condition.`,
      priority: hasMismatch ? "high" : "medium",
      confidence: 1,
      state: "open",
      evidenceRefs: [repoUrl, ...sample.map((contract) => contract.id)],
      details: { chainId: Number(chainId), repoUrl, resultSummary, contractIds: contracts.map((contract) => contract.id) },
      decisionContext: {
        category: "Shared source-verification gap",
        whatHappened: `Qwatch could not establish a reproducible full repository-source match for ${contracts.length} deployed contracts attributed to ${repoUrl} on chain ${chainId}. The analyzer recorded: ${resultSummary}.`,
        whyItMatters: "This is one shared provenance problem. Until it is resolved, Qwatch cannot prove that repository-level permissions and behavior exactly describe these deployed contracts.",
        decisionQuestion: "Which repository and pinned revision are authoritative for this deployed contract set?",
        recommendedNextStep: "Provide or confirm the authoritative deployment/source revision once, then rerun verification for the group. Treat this as an evidence gap—not a confirmed vulnerability.",
        evidence: [
          { label: "Chain", value: chainId },
          { label: "Verification results", value: resultSummary },
          { label: "Attributed repository", value: repoUrl, mono: true },
          { label: "Affected contracts", value: String(contracts.length) },
          { label: "Examples", value: sample.map(humanName).join(", ") },
        ],
      },
    });
  }
  if ((manifest.contracts?.length ?? 0) > 0 && (manifest.monitoring_plan?.watch_events?.length ?? 0) === 0) {
    items.push({
      id: "monitoring:no-watch-targets",
      targetKind: "attention_item",
      targetId: "monitoring:no-watch-targets",
      kind: "monitoring_gap",
      title: "No monitoring targets configured",
      summary: "Deployed contracts were discovered but no event watch targets were emitted.",
      priority: "high",
      confidence: 1,
      state: "open",
      evidenceRefs: ["manifest.monitoring_plan"],
      decisionContext: {
        category: "Monitoring coverage",
        whatHappened: "Qwatch found address claims but could not emit event-watch targets from the validated deployed-contract scope.",
        whyItMatters: "Upgrades and authority transfers may go unnoticed until a new baseline is run.",
        decisionQuestion: "Which verified production contracts should be monitored for upgrades and authority changes?",
        recommendedNextStep: "Resolve the production chain/address set first, then regenerate monitoring targets from a successor baseline.",
        evidence: [{ label: "Manifest evidence", value: "manifest.monitoring_plan", mono: true }],
      },
    });
  }
  const runWarnings = manifest.run?.warnings ?? [];
  if (runWarnings.length) {
    const warningSamples = runWarnings.slice(0, 8);
    items.push({
      id: "warnings:baseline-limitations",
      targetKind: "attention_item",
      targetId: "warnings:baseline-limitations",
      kind: "data_quality",
      title: `Review ${runWarnings.length} baseline limitations`,
      summary: `Qwatch recorded ${runWarnings.length} evidence or analysis limitations for this baseline.`,
      priority: "medium",
      confidence: 1,
      state: "open",
      evidenceRefs: ["manifest.run.warnings"],
      decisionContext: {
        category: "Analysis limitations",
        whatHappened: `The analysis recorded ${runWarnings.length} limitations covering missing deployment proof, source-only evidence, unresolved providers, historical configurations, or tool provenance. These are uncertainty disclosures, not ${runWarnings.length} separate security findings.`,
        whyItMatters: "A limitation only needs administrator action when it blocks a decision the DAO intends to make from this baseline.",
        decisionQuestion: "Do any of these limitations prevent you from relying on this baseline for the dashboard's stated objective?",
        recommendedNextStep: "Review the examples and obtain missing evidence only for decision-blocking limitations. Otherwise acknowledge the bundle as accepted uncertainty for this baseline.",
        evidence: [
          { label: "Recorded limitations", value: String(runWarnings.length) },
          ...warningSamples.map((warning: string, index: number) => ({ label: `Example ${index + 1}`, value: warning })),
          { label: "Manifest evidence", value: "manifest.run.warnings", mono: true },
        ],
      },
    });
  }

  const byTarget = new Map<string, any[]>();
  for (const event of feedback) {
    if (!byTarget.has(event.targetId)) byTarget.set(event.targetId, []);
    byTarget.get(event.targetId)?.push(event);
  }
  return items.map((item) => {
    const events = byTarget.get(item.targetId) ?? [];
    const next = { ...item, feedbackCount: events.length };
    for (const event of events) {
      if (event.capabilityId.startsWith("attention.acknowledge")) next.state = "acknowledged";
      if (event.capabilityId.startsWith("attention.mark_expected")) next.state = "expected";
      if (event.capabilityId.startsWith("attention.resolve")) next.state = "resolved";
      if (event.capabilityId.startsWith("attention.change_priority") && event.value?.priority) next.priority = event.value.priority;
    }
    return next;
  });
}

function materialChanges(manifest: any, feedback: any[]) {
  return (manifest?.previous_manifest_diff?.changes ?? []).map((change: any, index: number) => {
    const id = `change:${changeId(change, index)}`;
    const related = feedback.filter((event) => event.targetId === id);
    const classification = [...related].reverse().find((event) => event.capabilityId.startsWith("change.classify"))?.value?.classification;
    return {
      id,
      targetKind: "material_change",
      targetId: id,
      kind: change.kind,
      label: String(change.kind ?? "change").replaceAll("_", " "),
      subject: change.id ?? change.roleId ?? change.address ?? "Unknown subject",
      classification: classification ?? null,
      details: change,
      evidenceRefs: ["manifest.previous_manifest_diff"],
    };
  });
}

function authorityExposure(manifest: any) {
  const orphaned = manifest?.governance_surface?.orphaned_powers ?? [];
  const orphanedAddresses = new Set(orphaned.map((entry: any) => String(entry.holder).toLowerCase()));
  const items = (manifest?.roles ?? []).flatMap((role: any) =>
    (role.holders ?? []).map((holder: any) => ({
      id: `authority:${role.id}:${holder.address}`,
      targetKind: "authority_holder",
      targetId: holder.address,
      roleId: role.id,
      address: holder.address,
      identity: holder.identity ?? "unknown",
      orphaned: orphanedAddresses.has(String(holder.address).toLowerCase()),
      description: role.semantic?.description ?? null,
      evidenceRefs: [role.id, holder.address],
    })),
  );
  return { items, orphanedCount: items.filter((item: any) => item.orphaned).length, totalHolders: items.length };
}

function verificationCoverage(manifest: any) {
  const allContracts = manifest?.contracts ?? [];
  const contracts = allContracts.filter(verificationEligible);
  const resolved = contracts.filter((contract: any) => contract.status === "resolved");
  const fullMatches = contracts.filter((contract: any) => contract.verification?.match === "full_match");
  return {
    total: contracts.length,
    excludedContext: allContracts.length - contracts.length,
    resolved: resolved.length,
    fullMatches: fullMatches.length,
    gaps: contracts
      .filter((contract: any) => contract.verification?.match !== "full_match")
      .map((contract: any) => ({
        id: contract.id,
        name: humanName(contract),
        address: contract.address,
        status: contract.status,
        match: contract.verification?.match ?? "unknown",
      })),
  };
}

function hydrateBlock(block: any, context: any) {
  const params = block.data?.params ?? {};
  switch (block.data?.dataset) {
    case "attention.list": {
      let values = attentionItems(context.details, context.feedback);
      if (Array.isArray(params.priorities)) values = values.filter((item) => params.priorities.includes(item.priority));
      if (!params.includeResolved) values = values.filter((item) => item.state !== "resolved");
      const rank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
      values.sort((left, right) => (rank[right.priority] ?? 0) - (rank[left.priority] ?? 0));
      return limited(values, params.limit, 20);
    }
    case "changes.material":
      return limited(materialChanges(context.manifest, context.feedback), params.limit, 30);
    case "authority.exposure": {
      const exposure = authorityExposure(context.manifest);
      const values = params.orphanedOnly ? exposure.items.filter((item: any) => item.orphaned) : exposure.items;
      return { ...exposure, items: limited(values, params.limit, 50) };
    }
    case "verification.coverage":
      return verificationCoverage(context.manifest);
    case "admin_input.open_requests": {
      let values = context.inputRequests;
      if (Array.isArray(params.priorities)) values = values.filter((item: any) => params.priorities.includes(item.priority));
      return limited(values, params.limit, 20);
    }
    default:
      return null;
  }
}

export const getForRun = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (!run) return null;
    const dashboards = await ctx.db.query("dashboards").withIndex("by_run", (q) => q.eq("runId", runId)).order("desc").take(20);
    const dashboard = dashboards[0] ?? null;
    const [manifestDocument, feedback, inputRequests, proposals, activeLearnings] = await Promise.all([
      ctx.db.query("manifests").withIndex("by_run", (q) => q.eq("runId", runId)).unique(),
      ctx.db.query("adminFeedbackEvents").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      dashboard
        ? ctx.db.query("adminInputRequests").withIndex("by_dashboard", (q) => q.eq("dashboardId", dashboard._id)).collect()
        : Promise.resolve([]),
      ctx.db.query("learningProposals").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("daoLearnings").withIndex("by_dao_and_status", (q) => q.eq("daoId", run.daoId).eq("status", "active")).collect(),
    ]);
    if (!dashboard) {
      return { dashboard: null, blocks: [], feedback, inputRequests: [], proposals, activeLearnings };
    }
    const openRequests = inputRequests.filter((entry: any) => entry.status === "open" && (!entry.expiresAt || entry.expiresAt > Date.now()));
    const context = {
      details: { run, manifest: manifestDocument },
      manifest: manifestDocument?.manifest,
      feedback,
      inputRequests: openRequests,
    };
    return {
      dashboard,
      blocks: (dashboard.spec?.blocks ?? []).map((block: any) => ({ ...block, value: hydrateBlock(block, context) })),
      feedback,
      inputRequests: openRequests,
      proposals: proposals.sort((left, right) => right.createdAt - left.createdAt),
      activeLearnings,
      observedAtBlocks: run.observedAtBlocks ?? [],
    };
  },
});

export const shadowForRun = query({
  args: { token: v.string(), runId: v.id("daoRuns") },
  handler: async (ctx, { token, runId }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run) return null;
    const [dashboards, feedback, inputRequests, proposals, activeLearnings] = await Promise.all([
      ctx.db.query("dashboards").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("adminFeedbackEvents").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("adminInputRequests").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("learningProposals").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("daoLearnings").withIndex("by_dao_and_status", (q) => q.eq("daoId", run.daoId).eq("status", "active")).collect(),
    ]);
    return { dashboards, feedback, inputRequests, proposals, activeLearnings };
  },
});

export const shadowRunForProposal = query({
  args: { token: v.string(), proposalId: v.id("learningProposals") },
  handler: async (ctx, { token, proposalId }) => {
    requireServiceToken(token);
    return (await ctx.db.get(proposalId))?.runId ?? null;
  },
});

export const shadowRunForInputRequest = query({
  args: { token: v.string(), requestId: v.id("adminInputRequests") },
  handler: async (ctx, { token, requestId }) => {
    requireServiceToken(token);
    return (await ctx.db.get(requestId))?.runId ?? null;
  },
});

export const create = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    conversationId: v.optional(v.id("conversations")),
    spec: v.any(),
    inputRequests: v.array(v.any()),
    manifestHash: v.optional(v.string()),
    actorId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run) throw new Error("DAO run was not found");
    if (args.conversationId) {
      const conversation = await ctx.db.get(args.conversationId);
      if (!conversation || conversation.runId !== args.runId) throw new Error("Conversation does not belong to this run");
    }
    const dashboardId = await ctx.db.insert("dashboards", {
      daoId: run.daoId,
      runId: args.runId,
      conversationId: args.conversationId,
      schemaVersion: args.spec.schemaVersion,
      catalogVersion: args.spec.catalogVersion,
      title: args.spec.title,
      intent: args.spec.intent,
      spec: args.spec,
      manifestHash: args.manifestHash,
      createdBy: args.actorId,
      createdAt: args.now,
      updatedAt: args.now,
    });
    for (const request of args.inputRequests.slice(0, 8)) {
      await ctx.db.insert("adminInputRequests", {
        daoId: run.daoId,
        runId: args.runId,
        dashboardId,
        targetKind: request.target.kind,
        targetId: request.target.id,
        capabilityId: request.capability,
        title: request.title,
        question: request.question,
        whyNeeded: request.whyNeeded,
        priority: request.priority,
        answerSchema: request.answerSchema,
        evidenceRefs: request.evidenceRefs,
        manifestHash: args.manifestHash,
        status: "open",
        expiresAt: request.expiresAt,
        createdAt: args.now,
        updatedAt: args.now,
      });
    }
    return { dashboardId };
  },
});

function proposalFor(capabilityId: string) {
  if (capabilityId.startsWith("attention.change_priority")) return { kind: "priority_policy" as const, risk: "medium" as const };
  if (capabilityId.startsWith("entity.identify_wallet")) return { kind: "identity_mapping" as const, risk: "high" as const };
  if (capabilityId.startsWith("attention.resolve")) return { kind: "playbook" as const, risk: "medium" as const };
  if (capabilityId.startsWith("dashboard.block_preference")) return { kind: "dashboard_preference" as const, risk: "low" as const };
  if (capabilityId.startsWith("attention.mark_expected") || capabilityId.startsWith("change.classify")) {
    return { kind: "dao_memory" as const, risk: "medium" as const };
  }
  return null;
}

export const recordFeedback = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    dashboardId: v.optional(v.id("dashboards")),
    requestId: v.optional(v.id("adminInputRequests")),
    actorId: v.string(),
    source: v.union(v.literal("inline"), v.literal("conversation")),
    targetKind: v.string(),
    targetId: v.string(),
    capabilityId: v.string(),
    value: v.any(),
    reason: v.optional(v.string()),
    evidenceRefs: v.array(v.string()),
    manifestHash: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run) throw new Error("DAO run was not found");
    if (args.dashboardId) {
      const dashboard = await ctx.db.get(args.dashboardId);
      if (!dashboard || dashboard.runId !== args.runId) throw new Error("Dashboard does not belong to this run");
    }
    const feedbackId = await ctx.db.insert("adminFeedbackEvents", {
      daoId: run.daoId,
      runId: args.runId,
      dashboardId: args.dashboardId,
      requestId: args.requestId,
      actorId: args.actorId,
      source: args.source,
      targetKind: args.targetKind,
      targetId: args.targetId,
      capabilityId: args.capabilityId,
      value: args.value,
      reason: args.reason,
      evidenceRefs: args.evidenceRefs,
      manifestHash: args.manifestHash,
      createdAt: args.now,
    });
    if (args.requestId) {
      const inputRequest = await ctx.db.get(args.requestId);
      if (!inputRequest || inputRequest.runId !== args.runId) throw new Error("Input request does not belong to this run");
      await ctx.db.patch(args.requestId, { status: "answered", answeredByFeedbackId: feedbackId, updatedAt: args.now });
    }
    const proposal = proposalFor(args.capabilityId);
    let proposalId = null;
    if (proposal) {
      proposalId = await ctx.db.insert("learningProposals", {
        daoId: run.daoId,
        runId: args.runId,
        dashboardId: args.dashboardId,
        kind: proposal.kind,
        proposedChange: {
          target: { kind: args.targetKind, id: args.targetId },
          capabilityId: args.capabilityId,
          value: args.value,
        },
        sourceFeedbackIds: [feedbackId],
        reason: args.reason ?? args.value?.reason ?? args.value?.resolution ?? `Learn from ${args.capabilityId}`,
        confidence: 1,
        risk: proposal.risk,
        status: "pending",
        createdAt: args.now,
        updatedAt: args.now,
      });
    }
    return { feedbackId, proposalId };
  },
});

export const reviewProposal = mutation({
  args: {
    token: v.string(),
    proposalId: v.id("learningProposals"),
    status: v.union(v.literal("approved"), v.literal("rejected")),
    actorId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const proposal = await ctx.db.get(args.proposalId);
    if (!proposal || proposal.status !== "pending") throw new Error("Learning proposal is not pending");
    await ctx.db.patch(args.proposalId, {
      status: args.status,
      reviewedBy: args.actorId,
      reviewedAt: args.now,
      updatedAt: args.now,
    });
    if (args.status === "approved") {
      await ctx.db.insert("daoLearnings", {
        daoId: proposal.daoId,
        kind: proposal.kind,
        value: proposal.proposedChange,
        sourceProposalId: proposal._id,
        status: "active",
        approvedBy: args.actorId,
        createdAt: args.now,
        updatedAt: args.now,
      });
    }
    return { proposalId: args.proposalId, status: args.status };
  },
});

export const listActiveLearnings = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (!run) return [];
    return await ctx.db
      .query("daoLearnings")
      .withIndex("by_dao_and_status", (q) => q.eq("daoId", run.daoId).eq("status", "active"))
      .collect();
  },
});

export const dismissInputRequest = mutation({
  args: { token: v.string(), requestId: v.id("adminInputRequests"), actorId: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const request = await ctx.db.get(args.requestId);
    if (!request || request.status !== "open") throw new Error("Input request is not open");
    await ctx.db.patch(args.requestId, { status: "dismissed", updatedAt: args.now });
    return { requestId: args.requestId, dismissedBy: args.actorId };
  },
});
