import assert from "node:assert/strict";
import test from "node:test";

import {
  discoverGithubOrganization,
  inferRepositoryRole,
  parseGithubOrganizationUrl,
} from "../src/github-organization.mjs";

test("accepts a GitHub organization URL and rejects repository URLs", () => {
  assert.deepEqual(parseGithubOrganizationUrl("https://github.com/Uniswap"), {
    login: "Uniswap",
    organizationUrl: "https://github.com/Uniswap",
  });
  assert.deepEqual(parseGithubOrganizationUrl("https://github.com/orgs/reflexer-labs"), {
    login: "reflexer-labs",
    organizationUrl: "https://github.com/reflexer-labs",
  });
  assert.throws(() => parseGithubOrganizationUrl("https://github.com/Uniswap/v4-core"), /organization URL/);
});

test("infers repository evidence roles from public metadata", () => {
  assert.equal(inferRepositoryRole({ name: "v4-core", language: "Solidity", topics: [] }), "contract_source");
  assert.equal(inferRepositoryRole({ name: "protocol-subgraph", language: "TypeScript", topics: [] }), "subgraph");
  assert.equal(inferRepositoryRole({ name: "docs", language: "MDX", topics: [] }), "documentation");
});

test("discovers active source repositories and ranks contracts first", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const body = url.includes("/repos?")
      ? [
          { name: "interface", full_name: "acme/interface", html_url: "https://github.com/acme/interface", language: "TypeScript", topics: [], size: 10, fork: false, archived: false, disabled: false, visibility: "public", pushed_at: "2026-01-01", stargazers_count: 2 },
          { name: "core", full_name: "acme/core", html_url: "https://github.com/acme/core", language: "Solidity", topics: [], size: 20, fork: false, archived: false, disabled: false, visibility: "public", pushed_at: "2026-01-01", stargazers_count: 1 },
          { name: "old", full_name: "acme/old", html_url: "https://github.com/acme/old", language: "Solidity", topics: [], size: 20, fork: false, archived: true, disabled: false, visibility: "public" },
        ]
      : { login: "acme", name: "Acme Protocol", html_url: "https://github.com/acme", public_repos: 3 };
    return { ok: true, status: 200, headers: new Headers(), json: async () => body };
  };
  const result = await discoverGithubOrganization("https://github.com/acme", { token: null, fetchImpl });
  assert.equal(result.name, "Acme Protocol");
  assert.equal(result.repositories.length, 2);
  assert.equal(result.repositories[0].repoUrl, "https://github.com/acme/core");
  assert.equal(result.repositories[0].role, "contract_source");
  assert.equal(result.summary.contractCandidateCount, 1);
  assert.equal(calls.length, 2);
});
