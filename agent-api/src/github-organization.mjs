const MAX_ORGANIZATION_PAGES = 10;
export const MAX_ANALYSIS_REPOSITORIES = 50;

const CONTRACT_LANGUAGES = new Set(["solidity", "vyper", "move", "cairo", "rust"]);

export function parseGithubOrganizationUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a valid GitHub organization URL");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const login = parts.length === 1 ? parts[0] : parts.length === 2 && parts[0].toLowerCase() === "orgs" ? parts[1] : null;
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || !login || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(login)) {
    throw new Error("Use an organization URL such as https://github.com/Uniswap");
  }
  return { login, organizationUrl: `https://github.com/${login}` };
}

function repositoryText(repository) {
  return [repository.name, repository.description, ...(Array.isArray(repository.topics) ? repository.topics : [])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function inferRepositoryRole(repository) {
  const text = repositoryText(repository);
  const language = String(repository.language ?? "").toLowerCase();
  if (CONTRACT_LANGUAGES.has(language) || /\b(smart[- ]?contracts?|solidity|vyper|evm|on[- ]?chain|protocol[- ]?core|cairo|move contracts?)\b/.test(text)) return "contract_source";
  if (/\b(subgraph|substreams?|indexer|indexing)\b/.test(text)) return "subgraph";
  if (/\b(deployments?|addresses|registry|chain config)\b/.test(text)) return "deployment_registry";
  if (/\b(governance|governor|proposals?|dao)\b/.test(text)) return "governance";
  if (/\b(sdk|client library|bindings)\b/.test(text)) return "sdk";
  if (/\b(docs?|documentation|whitepaper|specification)\b/.test(text)) return "documentation";
  if (/\b(interface|frontend|web app|application|dashboard)\b/.test(text)) return "application";
  return "unknown";
}

function repositoryScore(repository, role) {
  const roleScores = {
    contract_source: 1_000,
    deployment_registry: 700,
    governance: 600,
    subgraph: 500,
    sdk: 400,
    documentation: 300,
    application: 200,
    unknown: 0,
  };
  const pushedAt = Date.parse(repository.pushed_at ?? "") || 0;
  const recency = Math.max(0, 100 - Math.floor((Date.now() - pushedAt) / (30 * 24 * 60 * 60 * 1_000)));
  return roleScores[role] + Math.min(100, Math.log2((repository.stargazers_count ?? 0) + 1) * 10) + recency;
}

async function githubJson(path, { token, fetchImpl }) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Qwatch-DAO-Discovery",
    "X-GitHub-Api-Version": "2026-03-10",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetchImpl(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (response.status === 403 && remaining === "0") throw new Error("GitHub API rate limit reached; configure GITHUB_TOKEN and try again");
    if (response.status === 404) throw new Error("GitHub organization was not found or has no public visibility");
    throw new Error(`GitHub organization discovery failed (${response.status})`);
  }
  return await response.json();
}

export async function discoverGithubOrganization(value, { token = process.env.GITHUB_TOKEN, fetchImpl = fetch } = {}) {
  const parsed = parseGithubOrganizationUrl(value);
  const organization = await githubJson(`/orgs/${encodeURIComponent(parsed.login)}`, { token, fetchImpl });
  const repositories = [];
  for (let page = 1; page <= MAX_ORGANIZATION_PAGES; page += 1) {
    const pageRepositories = await githubJson(`/orgs/${encodeURIComponent(parsed.login)}/repos?type=sources&sort=pushed&direction=desc&per_page=100&page=${page}`, { token, fetchImpl });
    if (!Array.isArray(pageRepositories)) throw new Error("GitHub returned an invalid repository listing");
    repositories.push(...pageRepositories);
    if (pageRepositories.length < 100) break;
  }
  const active = repositories.filter((repository) =>
    repository &&
    repository.fork !== true &&
    repository.archived !== true &&
    repository.disabled !== true &&
    repository.visibility !== "private" &&
    typeof repository.html_url === "string" &&
    Number(repository.size ?? 0) > 0,
  );
  const ranked = active
    .map((repository) => {
      const role = inferRepositoryRole(repository);
      return { repository, role, score: repositoryScore(repository, role) };
    })
    .sort((left, right) => right.score - left.score || String(left.repository.full_name).localeCompare(String(right.repository.full_name)));
  const selected = ranked.slice(0, MAX_ANALYSIS_REPOSITORIES);
  if (!selected.length) throw new Error("The GitHub organization has no active public source repositories to analyze");
  return {
    name: String(organization.name || organization.login || parsed.login).trim(),
    organizationLogin: String(organization.login || parsed.login),
    organizationUrl: typeof organization.html_url === "string" ? organization.html_url : parsed.organizationUrl,
    repositories: selected.map(({ repository, role }) => ({
      repoUrl: repository.html_url,
      role,
      label: repository.name,
    })),
    summary: {
      publicRepositoryCount: Number(organization.public_repos ?? repositories.length),
      discoveredSourceCount: repositories.length,
      activeSourceCount: active.length,
      selectedForAnalysisCount: selected.length,
      contractCandidateCount: ranked.filter((entry) => entry.role === "contract_source").length,
      omittedCount: Math.max(0, active.length - selected.length),
      truncated: active.length > selected.length || repositories.length >= MAX_ORGANIZATION_PAGES * 100,
      discoveredAt: Date.now(),
    },
  };
}
