import assert from "node:assert/strict";
import test from "node:test";

import {
  ADMIN_SLOT,
  IMPLEMENTATION_SLOT,
  PROPOSAL_CREATED_TOPIC,
  decodeProposalCreated,
  parseTallyProposalUrl,
  readGovernanceProposal,
} from "../src/governance-proposals.mjs";

const PROPOSAL_ID = "67343731151183646038469029978856675118140374789455081644653759514691548970153";
const GOVERNOR = "0xe807f3282f3391d237BA8B9bECb0d8Ea3ba23777";
const TARGET = "0x9Ff826860689483181C5FAc9628fd2F70275A700";
const ACCOUNT = "0xFE2612D67039A1bD3aD50Fd1C59305a3870dD381";
const TX_HASH = `0x${"45".repeat(32)}`;
const CALLDATA = `0x35b28153${"0".repeat(24)}${ACCOUNT.slice(2).toLowerCase()}`;

function uintWord(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function addressWord(value) {
  return value.slice(2).toLowerCase().padStart(64, "0");
}

function dynamicBytes(value) {
  const clean = Buffer.isBuffer(value) ? value.toString("hex") : value.replace(/^0x/, "");
  return `${uintWord(clean.length / 2)}${clean.padEnd(Math.ceil(clean.length / 64) * 64, "0")}`;
}

function staticArray(values, encode) {
  return `${uintWord(values.length)}${values.map(encode).join("")}`;
}

function dynamicArray(values, encode) {
  let cursor = values.length * 32;
  const encoded = values.map(encode);
  const offsets = encoded.map((value) => {
    const offset = uintWord(cursor);
    cursor += value.length / 2;
    return offset;
  });
  return `${uintWord(values.length)}${offsets.join("")}${encoded.join("")}`;
}

function proposalCreatedData() {
  const tails = [
    staticArray([TARGET], addressWord),
    staticArray([0], uintWord),
    dynamicArray([""], (value) => dynamicBytes(Buffer.from(value))),
    dynamicArray([CALLDATA], dynamicBytes),
    dynamicBytes(Buffer.from("Authorize DenominatedOracle for HAI / USD")),
  ];
  let cursor = 9 * 32;
  const offsets = tails.map((tail) => {
    const offset = uintWord(cursor);
    cursor += tail.length / 2;
    return offset;
  });
  const heads = [
    uintWord(PROPOSAL_ID),
    addressWord(ACCOUNT),
    offsets[0],
    offsets[1],
    offsets[2],
    offsets[3],
    uintWord(1_786_052_763),
    uintWord(1_786_182_363),
    offsets[4],
  ];
  return `0x${heads.join("")}${tails.join("")}`;
}

function nextData() {
  return {
    buildId: "fixture-build",
    props: {
      pageProps: {
        proposal: {
          id: "tally-1",
          onchainId: PROPOSAL_ID,
          status: "defeated",
          metadata: { title: "Authorize DenominatedOracle for HAI / USD", description: "Authorize DenominatedOracle for HAI / USD" },
          governor: { id: `eip155:10:${GOVERNOR}`, type: "openzeppelingovernor", token: { symbol: "KITE", decimals: 18 } },
          proposer: { address: ACCOUNT },
          executableCalls: [{
            target: TARGET,
            value: "0",
            calldata: CALLDATA,
            decodedCalldata: {
              signature: "addAuthorization(address)",
              parameters: [{ name: "_account", type: "address", value: ACCOUNT }],
            },
          }],
          events: [{ type: "created" }],
        },
        dehydratedState: {
          queries: [{ state: { data: { proposal: {
            onchainId: PROPOSAL_ID,
            events: [{ type: "created", txHash: TX_HASH }],
          } } } }],
        },
      },
    },
  };
}

test("accepts only exact bounded Tally proposal URLs", () => {
  assert.equal(parseTallyProposalUrl(`https://www.tally.xyz/gov/hai/proposal/${PROPOSAL_ID}`).onchainId, PROPOSAL_ID);
  assert.throws(() => parseTallyProposalUrl(`https://example.com/gov/hai/proposal/${PROPOSAL_ID}`), /Only https/);
  assert.throws(() => parseTallyProposalUrl("https://www.tally.xyz/gov/hai"), /Expected a Tally URL/);
});

test("decodes the governor ProposalCreated event payload", () => {
  const decoded = decodeProposalCreated(proposalCreatedData());
  assert.equal(decoded.proposalId, PROPOSAL_ID);
  assert.equal(decoded.proposer, ACCOUNT.toLowerCase());
  assert.deepEqual(decoded.targets, [TARGET.toLowerCase()]);
  assert.deepEqual(decoded.values, ["0"]);
  assert.deepEqual(decoded.signatures, [""]);
  assert.deepEqual(decoded.calldatas, [CALLDATA]);
  assert.equal(decoded.description, "Authorize DenominatedOracle for HAI / USD");
});

test("retrieves Tally calls and verifies them independently through read-only RPC", async () => {
  const rpcCalls = [];
  const rpcProviders = {
    get(chainId) { return chainId === 10 ? { id: "op" } : null; },
    describe() { return [{ id: "op", chainId: 10, kind: "discovered_public", endpointHost: "rpc.example.invalid" }]; },
    async call(chainId, method, params) {
      rpcCalls.push({ chainId, method, params });
      if (method === "eth_call") return { result: "0x03" };
      if (method === "eth_getTransactionReceipt") return { result: {
        transactionHash: TX_HASH,
        blockNumber: "0x94008d1",
        logs: [{ address: GOVERNOR, topics: [PROPOSAL_CREATED_TOPIC], data: proposalCreatedData(), logIndex: "0xbd" }],
      } };
      if (method === "eth_getCode") return { result: "0x60006000" };
      if (method === "eth_getStorageAt") return { result: `0x${"0".repeat(64)}` };
      throw new Error(`Unexpected RPC method ${method}`);
    },
  };
  const fetchImpl = async () => new Response(
    `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData())}</script></html>`,
    { status: 200, headers: { "Content-Type": "text/html" } },
  );

  const result = await readGovernanceProposal({
    proposalUrl: `https://www.tally.xyz/gov/hai/proposal/${PROPOSAL_ID}`,
    fetchImpl,
    rpcProviders,
    now: () => 0,
  });

  assert.equal(result.proposal.creationTransactionHash, TX_HASH);
  assert.equal(result.proposal.executableCalls[0].signature, "addAuthorization(address)");
  assert.equal(result.onchain.state.label, "defeated");
  assert.equal(result.onchain.creationEvent.exactCallsMatchTally, true);
  assert.equal(result.onchain.targets[0].hasCode, true);
  assert.equal(result.warnings.length, 0);
  assert.ok(rpcCalls.some((call) => call.method === "eth_getStorageAt" && call.params[1] === IMPLEMENTATION_SLOT));
  assert.ok(rpcCalls.some((call) => call.method === "eth_getStorageAt" && call.params[1] === ADMIN_SLOT));
});
