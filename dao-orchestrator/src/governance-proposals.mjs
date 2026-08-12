const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const UINT256_MAX = (1n << 256n) - 1n;
const PROPOSAL_CREATED_TOPIC = "0x7d84a6263ae0d98d3329bd7b46bb4e8d6f98cd35a7adb45c274c8b7fd5ebd5e0";
const STATE_SELECTOR = "0x3e4f49e6";
const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
const GOVERNOR_STATES = ["pending", "active", "canceled", "defeated", "succeeded", "queued", "expired", "executed"];

function boundedString(value, maxLength = 20_000) {
  return typeof value === "string" ? value.slice(0, maxLength) : null;
}

function normalizedAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value) ? value : null;
}

function normalizedHash(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value) ? value : null;
}

function chainIdFrom(value) {
  const match = typeof value === "string" ? value.match(/^eip155:(\d+)$/) : null;
  const chainId = match ? Number(match[1]) : Number(value);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : null;
}

function addressFromAccountId(value) {
  const match = typeof value === "string" ? value.match(/^eip155:\d+:(0x[0-9a-fA-F]{40})$/) : null;
  return match?.[1] ?? normalizedAddress(value);
}

export function parseTallyProposalUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("proposalUrl must be a valid Tally proposal URL");
  }
  if (url.protocol !== "https:" || !["tally.xyz", "www.tally.xyz"].includes(url.hostname.toLowerCase())) {
    throw new Error("Only https://www.tally.xyz governance proposal URLs are supported");
  }
  const match = url.pathname.match(/^\/gov\/([A-Za-z0-9_-]{1,100})\/proposal\/(\d{1,78})\/?$/);
  if (!match) throw new Error("Expected a Tally URL shaped like /gov/{slug}/proposal/{onchainId}");
  const onchainId = BigInt(match[2]);
  if (onchainId > UINT256_MAX) throw new Error("Tally proposal ID exceeds uint256");
  return {
    url: `https://www.tally.xyz/gov/${match[1]}/proposal/${match[2]}`,
    slug: match[1],
    onchainId: match[2],
  };
}

async function responseText(response, maxBytes = MAX_PAGE_BYTES) {
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw new Error("Tally proposal page exceeded 2 MiB");
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("Tally proposal page exceeded 2 MiB");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

export function extractTallyNextData(html) {
  const match = typeof html === "string"
    ? html.match(/<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)
    : null;
  if (!match) throw new Error("Tally page did not contain __NEXT_DATA__ proposal state");
  try {
    return JSON.parse(match[1]);
  } catch {
    throw new Error("Tally __NEXT_DATA__ was not valid JSON");
  }
}

function proposalsFromNextData(nextData) {
  const pageProps = nextData?.props?.pageProps ?? {};
  const values = [pageProps.proposal];
  for (const query of pageProps.dehydratedState?.queries ?? []) values.push(query?.state?.data?.proposal);
  return values.filter((value) => value && typeof value === "object");
}

function firstValue(proposals, read) {
  for (const proposal of proposals) {
    const value = read(proposal);
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

function normalizeParameters(parameters) {
  return Array.isArray(parameters) ? parameters.slice(0, 100).map((parameter) => ({
    name: boundedString(parameter?.name, 200),
    type: boundedString(parameter?.type, 200),
    value: typeof parameter?.value === "string" ? parameter.value.slice(0, 20_000) : parameter?.value ?? null,
  })) : [];
}

export function normalizeTallyProposal(nextData, expected) {
  const proposals = proposalsFromNextData(nextData);
  if (proposals.length === 0) throw new Error("Tally page contained no proposal records");
  const onchainId = String(firstValue(proposals, (proposal) => proposal.onchainId) ?? "");
  if (onchainId !== expected.onchainId) throw new Error("Tally page proposal ID did not match the requested URL");
  const governorId = firstValue(proposals, (proposal) => proposal.governor?.id);
  const chainId = chainIdFrom(firstValue(proposals, (proposal) => proposal.chainId) ?? governorId?.split(":").slice(0, 2).join(":"));
  const executableCalls = firstValue(proposals, (proposal) => proposal.executableCalls) ?? [];
  // Tally repeats progressively richer versions of the same proposal in its
  // dehydrated query cache. The first summary event often omits its tx hash,
  // so select the richest creation event rather than trusting query order.
  const events = proposals.flatMap((proposal) => Array.isArray(proposal.events) ? proposal.events : []);
  const createdEvents = events.filter((event) => event?.type === "created");
  const createdEvent = createdEvents.find((event) => normalizedHash(event?.txHash))
    ?? createdEvents.find((event) => event?.block?.number || event?.block?.id)
    ?? createdEvents[0]
    ?? null;
  const metadata = firstValue(proposals, (proposal) => proposal.metadata) ?? {};
  const token = firstValue(proposals, (proposal) => proposal.governor?.token) ?? {};
  const governorAddress = addressFromAccountId(governorId)
    ?? normalizedAddress(firstValue(proposals, (proposal) => proposal.governor?.contracts?.governor?.address));
  const timelockAddress = addressFromAccountId(firstValue(proposals, (proposal) => proposal.governor?.timelockId));

  return {
    tallyId: boundedString(firstValue(proposals, (proposal) => proposal.id), 100),
    onchainId,
    title: boundedString(firstValue(proposals, (proposal) => proposal.metadata?.title) ?? metadata.description, 1_000),
    description: boundedString(metadata.description, 50_000),
    status: boundedString(firstValue(proposals, (proposal) => proposal.status), 100),
    chainId,
    governorAddress,
    governorType: boundedString(firstValue(proposals, (proposal) => proposal.governor?.type), 100),
    timelockAddress,
    token: {
      symbol: boundedString(token.symbol, 50),
      decimals: Number.isInteger(token.decimals) ? token.decimals : null,
    },
    proposer: normalizedAddress(firstValue(proposals, (proposal) => proposal.proposer?.address)),
    creator: normalizedAddress(firstValue(proposals, (proposal) => proposal.creator?.address)),
    quorum: boundedString(firstValue(proposals, (proposal) => proposal.quorum), 100),
    createdAt: boundedString(firstValue(proposals, (proposal) => proposal.createdAt), 100),
    start: boundedString(firstValue(proposals, (proposal) => proposal.start?.timestamp), 100),
    end: boundedString(firstValue(proposals, (proposal) => proposal.end?.timestamp), 100),
    creationBlockNumber: Number(createdEvent?.block?.number
      ?? String(createdEvent?.block?.id ?? "").split(":").at(-1)
      ?? firstValue(proposals, (proposal) => proposal.block?.number)
      ?? String(firstValue(proposals, (proposal) => proposal.block?.id) ?? "").split(":").at(-1)) || null,
    creationTransactionHash: normalizedHash(createdEvent?.txHash),
    voteStats: (firstValue(proposals, (proposal) => proposal.voteStats) ?? []).slice(0, 20).map((vote) => ({
      type: boundedString(vote?.type, 50),
      votesCount: boundedString(vote?.votesCount, 100),
      votersCount: Number.isInteger(vote?.votersCount) ? vote.votersCount : null,
      percent: Number.isFinite(vote?.percent) ? vote.percent : null,
    })),
    executableCalls: (Array.isArray(executableCalls) ? executableCalls : []).slice(0, 100).map((call, index) => ({
      index,
      target: normalizedAddress(call?.target),
      value: boundedString(call?.value, 100) ?? "0",
      calldata: boundedString(call?.calldata, 200_000),
      signature: boundedString(call?.decodedCalldata?.signature ?? call?.signature, 1_000),
      parameters: normalizeParameters(call?.decodedCalldata?.parameters),
    })),
  };
}

function cleanHex(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]*$/.test(value) ? value.slice(2).toLowerCase() : "";
}

function word(data, byteOffset) {
  const clean = cleanHex(data);
  const start = byteOffset * 2;
  if (start + 64 > clean.length) throw new Error("ProposalCreated event data was truncated");
  return clean.slice(start, start + 64);
}

function uintAt(data, byteOffset) {
  return BigInt(`0x${word(data, byteOffset)}`);
}

function safeOffset(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > MAX_PAGE_BYTES) throw new Error("ProposalCreated ABI offset was invalid");
  return number;
}

function dynamicBytes(data, byteOffset) {
  const clean = cleanHex(data);
  const length = safeOffset(uintAt(data, byteOffset));
  const start = (byteOffset + 32) * 2;
  if (start + length * 2 > clean.length) throw new Error("ProposalCreated dynamic value was truncated");
  return `0x${clean.slice(start, start + length * 2)}`;
}

function staticArray(data, byteOffset, mapper) {
  const length = safeOffset(uintAt(data, byteOffset));
  if (length > 1_000) throw new Error("ProposalCreated array exceeded 1,000 entries");
  return Array.from({ length }, (_, index) => mapper(word(data, byteOffset + 32 + index * 32)));
}

function dynamicArray(data, byteOffset, mapper) {
  const length = safeOffset(uintAt(data, byteOffset));
  if (length > 1_000) throw new Error("ProposalCreated array exceeded 1,000 entries");
  const offsetsStart = byteOffset + 32;
  return Array.from({ length }, (_, index) => {
    const relative = safeOffset(uintAt(data, offsetsStart + index * 32));
    return mapper(offsetsStart + relative);
  });
}

function utf8(hex) {
  return Buffer.from(cleanHex(hex), "hex").toString("utf8");
}

export function decodeProposalCreated(data) {
  const targetsOffset = safeOffset(uintAt(data, 64));
  const valuesOffset = safeOffset(uintAt(data, 96));
  const signaturesOffset = safeOffset(uintAt(data, 128));
  const calldatasOffset = safeOffset(uintAt(data, 160));
  const descriptionOffset = safeOffset(uintAt(data, 256));
  return {
    proposalId: uintAt(data, 0).toString(),
    proposer: `0x${word(data, 32).slice(-40)}`,
    targets: staticArray(data, targetsOffset, (entry) => `0x${entry.slice(-40)}`),
    values: staticArray(data, valuesOffset, (entry) => BigInt(`0x${entry}`).toString()),
    signatures: dynamicArray(data, signaturesOffset, (offset) => utf8(dynamicBytes(data, offset))),
    calldatas: dynamicArray(data, calldatasOffset, (offset) => dynamicBytes(data, offset)),
    voteStart: uintAt(data, 192).toString(),
    voteEnd: uintAt(data, 224).toString(),
    description: utf8(dynamicBytes(data, descriptionOffset)),
  };
}

function padUint256(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function storageAddress(value) {
  const clean = cleanHex(value);
  const address = clean.length === 64 ? `0x${clean.slice(-40)}` : null;
  return address && !/^0x0{40}$/.test(address) ? address : null;
}

function sameHex(left, right) {
  return cleanHex(left) === cleanHex(right);
}

async function onchainEvidence(proposal, rpcProviders, providerOptions) {
  if (!proposal.chainId || !proposal.governorAddress || !rpcProviders?.get(proposal.chainId, providerOptions)) {
    return { available: false, reason: "no_supported_rpc_or_governor" };
  }
  const provider = rpcProviders.describe([proposal.chainId], providerOptions)[0];
  const call = async (method, params) => (await rpcProviders.call(proposal.chainId, method, params, providerOptions)).result;
  const evidence = { available: true, provider, state: null, creationEvent: null, targets: [] };

  try {
    const stateResult = await call("eth_call", [{
      to: proposal.governorAddress,
      data: `${STATE_SELECTOR}${padUint256(proposal.onchainId)}`,
    }, "latest"]);
    const stateNumber = Number(BigInt(stateResult));
    evidence.state = { number: stateNumber, label: GOVERNOR_STATES[stateNumber] ?? "unknown" };
  } catch (error) {
    evidence.state = { error: error.message };
  }

  if (proposal.creationTransactionHash) {
    try {
      const receipt = await call("eth_getTransactionReceipt", [proposal.creationTransactionHash]);
      const log = receipt?.logs?.find((entry) =>
        entry?.address?.toLowerCase() === proposal.governorAddress.toLowerCase()
        && entry?.topics?.[0]?.toLowerCase() === PROPOSAL_CREATED_TOPIC,
      );
      if (!log) throw new Error("Governor receipt did not contain ProposalCreated");
      const decoded = decodeProposalCreated(log.data);
      const exactCalls = decoded.proposalId === proposal.onchainId
        && decoded.targets.length === proposal.executableCalls.length
        && decoded.targets.every((target, index) => target.toLowerCase() === proposal.executableCalls[index]?.target?.toLowerCase())
        && decoded.values.every((value, index) => value === proposal.executableCalls[index]?.value)
        && decoded.calldatas.every((calldata, index) => sameHex(calldata, proposal.executableCalls[index]?.calldata));
      evidence.creationEvent = {
        transactionHash: receipt.transactionHash,
        blockNumber: Number.parseInt(receipt.blockNumber, 16),
        logIndex: Number.parseInt(log.logIndex, 16),
        decoded,
        exactCallsMatchTally: exactCalls,
      };
    } catch (error) {
      evidence.creationEvent = { error: error.message };
    }
  }

  for (const target of [...new Set(proposal.executableCalls.map((entry) => entry.target).filter(Boolean))].slice(0, 20)) {
    try {
      const [code, implementation, admin] = await Promise.all([
        call("eth_getCode", [target, "latest"]),
        call("eth_getStorageAt", [target, IMPLEMENTATION_SLOT, "latest"]),
        call("eth_getStorageAt", [target, ADMIN_SLOT, "latest"]),
      ]);
      evidence.targets.push({
        address: target,
        hasCode: cleanHex(code).length > 0,
        codeSize: cleanHex(code).length / 2,
        eip1967Implementation: storageAddress(implementation),
        eip1967Admin: storageAddress(admin),
      });
    } catch (error) {
      evidence.targets.push({ address: target, error: error.message });
    }
  }
  return evidence;
}

export async function readGovernanceProposal({ proposalUrl, fetchImpl = fetch, rpcProviders, providerOptions, now = () => Date.now() }) {
  const expected = parseTallyProposalUrl(proposalUrl);
  const response = await fetchImpl(expected.url, {
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "Qwatch-DAO-Security/0.1 (+read-only governance analysis)",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Tally proposal page returned ${response.status}`);
  const nextData = extractTallyNextData(await responseText(response));
  const proposal = normalizeTallyProposal(nextData, expected);
  const onchain = await onchainEvidence(proposal, rpcProviders, providerOptions);
  const warnings = [];
  if (proposal.executableCalls.length === 0) warnings.push("Tally returned no executable calls");
  if (!onchain.available) warnings.push("On-chain proposal verification was unavailable");
  if (onchain.creationEvent?.error) warnings.push(`ProposalCreated verification failed: ${onchain.creationEvent.error}`);
  if (onchain.creationEvent && onchain.creationEvent.exactCallsMatchTally === false) warnings.push("Tally executable calls did not match the on-chain ProposalCreated event");
  return {
    schemaVersion: "governance-proposal-evidence-v1",
    source: {
      provider: "tally_page_next_data",
      url: expected.url,
      retrievedAt: new Date(now()).toISOString(),
      pageBuildId: boundedString(nextData.buildId, 200),
    },
    proposal,
    onchain,
    warnings,
  };
}

export { ADMIN_SLOT, IMPLEMENTATION_SLOT, PROPOSAL_CREATED_TOPIC };
