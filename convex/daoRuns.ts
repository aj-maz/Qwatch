import { v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";
// The policy is shared with the host-side repair controller tests.
// @ts-ignore JavaScript module intentionally has no generated Convex types.
import { repairCheckpointPolicy } from "../shared/checkpoint-repair-policy.mjs";

declare const process: { env: Record<string, string | undefined> };

const PHASES = [
  "intake",
  "graph",
  "extraction",
  "resolution",
  "matching",
  "facts",
  "interpretation",
  "assembly",
] as const;

const phaseName = v.union(
  v.literal("intake"),
  v.literal("extraction"),
  v.literal("resolution"),
  v.literal("matching"),
  v.literal("facts"),
  v.literal("interpretation"),
  v.literal("graph"),
  v.literal("assembly"),
);

const phaseStatus = v.union(
  v.literal("pending"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("skipped"),
  v.literal("failed"),
);

const repositoryRole = v.union(
  v.literal("contract_source"),
  v.literal("deployment_registry"),
  v.literal("subgraph"),
  v.literal("sdk"),
  v.literal("documentation"),
  v.literal("governance"),
  v.literal("application"),
  v.literal("unknown"),
);

type RepositoryRole = "contract_source" | "deployment_registry" | "subgraph" | "sdk" | "documentation" | "governance" | "application" | "unknown";

const repositoryInput = v.object({
  repoUrl: v.string(),
  role: repositoryRole,
  label: v.optional(v.string()),
});

function normalizedGithubUrl(value: string) {
  const url = new URL(value);
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || parts.length !== 2) {
    throw new Error("Only public GitHub repository URLs are accepted");
  }
  return `https://github.com/${parts[0].toLowerCase()}/${parts[1].replace(/\.git$/i, "").toLowerCase()}`;
}

function workspaceKey(repoUrl: string) {
  const parts = new URL(repoUrl).pathname.split("/").filter(Boolean);
  return parts.map((part) => part.replace(/\.git$/i, "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-")).join("--");
}

async function insertRun(ctx: any, args: {
  dao: any;
  sources: Array<{ evidenceSourceId: any; role: RepositoryRole; repoUrl: string; commitSha?: string; isPrimary: boolean }>;
  now: number;
  parentRunId?: any;
  revision: number;
  revisionReason?: string;
  reuseParentEvidence?: boolean;
}) {
  const primary = args.sources.find((source) => source.isPrimary) ?? args.sources[0];
  if (!primary) throw new Error("An investigation requires at least one repository source");
  const runId = await ctx.db.insert("daoRuns", {
    daoId: args.dao._id,
    repoUrl: primary.repoUrl,
    parentRunId: args.parentRunId,
    revision: args.revision,
    revisionReason: args.revisionReason,
    reuseParentEvidence: args.reuseParentEvidence,
    chainIds: [],
    status: "queued",
    completedPhases: [],
    progress: 0,
    warnings: [],
    attempt: 0,
    nextEventSequence: 1,
    createdAt: args.now,
    updatedAt: args.now,
  });
  for (const source of args.sources) {
    await ctx.db.insert("runEvidenceSources", {
      daoId: args.dao._id,
      runId,
      evidenceSourceId: source.evidenceSourceId,
      role: source.role,
      repoUrl: source.repoUrl,
      commitSha: source.commitSha,
      workspaceKey: workspaceKey(source.repoUrl),
      isPrimary: source.isPrimary,
      createdAt: args.now,
      updatedAt: args.now,
    });
  }
  for (const name of PHASES) {
    await ctx.db.insert("runPhases", { runId, name, status: "pending", attempt: 0, warnings: [], updatedAt: args.now });
  }
  await ctx.db.insert("runEvents", {
    runId,
    sequence: 0,
    kind: "info",
    message: args.parentRunId ? "Successor analysis queued with updated evidence" : "Analysis run queued",
    payload: { repositories: args.sources.map((source) => ({ repoUrl: source.repoUrl, role: source.role })) },
    createdAt: args.now,
  });
  await ctx.db.patch(args.dao._id, { latestRunId: runId, updatedAt: args.now });
  return runId;
}

const eventKind = v.union(
  v.literal("info"),
  v.literal("success"),
  v.literal("warning"),
  v.literal("error"),
  v.literal("needs_input"),
);

function requireServiceToken(token: string) {
  const expected = process.env.DAO_SERVICE_TOKEN;
  if (!expected || token !== expected) {
    throw new Error("Unauthorized DAO service request");
  }
}

function repoName(repoUrl: string) {
  const parts = new URL(repoUrl).pathname.split("/").filter(Boolean);
  return (parts.at(-1) ?? "DAO").replace(/\.git$/i, "");
}

async function appendEvent(
  ctx: any,
  run: any,
  args: {
    kind: "info" | "success" | "warning" | "error" | "needs_input";
    phase?: (typeof PHASES)[number];
    message: string;
    payload?: unknown;
    now: number;
  },
) {
  const sequence = run.nextEventSequence;
  await ctx.db.insert("runEvents", {
    runId: run._id,
    sequence,
    kind: args.kind,
    phase: args.phase,
    message: args.message,
    payload: args.payload,
    createdAt: args.now,
  });
  await ctx.db.patch(run._id, { nextEventSequence: sequence + 1, updatedAt: args.now });
}

async function upsertRepositorySources(
  ctx: any,
  daoId: any,
  repositories: Array<{ repoUrl: string; role: RepositoryRole; label?: string }>,
  now: number,
  createdBy: "user" | "agent" | "system" = "user",
  discoveredFrom?: string,
) {
  if (repositories.length > 50) throw new Error("A DAO can attach at most 50 repositories at a time");
  const sources = [];
  for (const repository of repositories) {
    const repoUrl = normalizedGithubUrl(repository.repoUrl.trim());
    const existing = await ctx.db
      .query("evidenceSources")
      .withIndex("by_dao_and_url", (q: any) => q.eq("daoId", daoId).eq("normalizedUrl", repoUrl))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        repoUrl,
        role: repository.role,
        label: repository.label?.trim().slice(0, 100) || existing.label,
        enabled: true,
        discoveredFrom: discoveredFrom ?? existing.discoveredFrom,
        updatedAt: now,
      });
      sources.push(await ctx.db.get(existing._id));
    } else {
      const evidenceSourceId = await ctx.db.insert("evidenceSources", {
        daoId,
        kind: "repository",
        role: repository.role,
        repoUrl,
        normalizedUrl: repoUrl,
        label: repository.label?.trim().slice(0, 100) || undefined,
        enabled: true,
        discoveredFrom,
        createdBy,
        createdAt: now,
        updatedAt: now,
      });
      sources.push(await ctx.db.get(evidenceSourceId));
    }
  }
  return sources.filter(Boolean);
}

async function sourcesForDaoRun(ctx: any, daoId: any, selectedSourceIds?: any[]) {
  const selected = selectedSourceIds?.length ? new Set(selectedSourceIds.map(String)) : null;
  const allSources = await ctx.db.query("evidenceSources").withIndex("by_dao", (q: any) => q.eq("daoId", daoId)).collect();
  const enabledSources = allSources.filter((source: any) => source.enabled && (!selected || selected.has(String(source._id))));
  if (selected && enabledSources.length !== selected.size) throw new Error("One or more selected repositories do not belong to this DAO or are disabled");
  if (!enabledSources.length) throw new Error("Attach at least one repository before starting an analysis");
  const primary = enabledSources.find((source: any) => source.role === "contract_source") ?? enabledSources[0];
  return enabledSources.map((source: any) => ({
    evidenceSourceId: source._id,
    role: source.role as RepositoryRole,
    repoUrl: source.repoUrl,
    isPrimary: source._id === primary._id,
  }));
}

async function createRunForDao(ctx: any, dao: any, now: number, selectedSourceIds?: any[], reason?: string) {
  const sources = await sourcesForDaoRun(ctx, dao._id, selectedSourceIds);
  const priorRuns = await ctx.db.query("daoRuns").withIndex("by_dao", (q: any) => q.eq("daoId", dao._id)).collect();
  const parent = dao.latestRunId ? await ctx.db.get(dao.latestRunId) : null;
  const revision = priorRuns.reduce((highest: number, run: any) => Math.max(highest, run.revision ?? 0), 0) + 1;
  const runId = await insertRun(ctx, {
    dao,
    sources,
    now,
    parentRunId: parent?._id,
    revision,
    revisionReason: reason ?? (parent ? "Analyze current DAO repository set" : "Initial DAO analysis"),
  });
  return { daoId: dao._id, runId, revision, sourceCount: sources.length };
}

async function activeGraphForDao(ctx: any, dao: any) {
  if (dao.activeGraphSnapshotId) {
    const active = await ctx.db.get(dao.activeGraphSnapshotId);
    if (active?.status === "completed") return active;
  }
  const snapshots = await ctx.db.query("graphSnapshots").withIndex("by_dao", (q: any) => q.eq("daoId", dao._id)).order("desc").collect();
  return snapshots.find((snapshot: any) => snapshot.status === "completed") ?? null;
}

export const createDao = mutation({
  args: { token: v.string(), name: v.string(), now: v.number() },
  handler: async (ctx, { token, name, now }) => {
    requireServiceToken(token);
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 100) throw new Error("DAO name must be between 2 and 100 characters");
    const daoId = await ctx.db.insert("daos", { name: cleanName, createdAt: now, updatedAt: now });
    return { daoId };
  },
});

export const bootstrapOrganization = mutation({
  args: {
    token: v.string(),
    name: v.string(),
    organizationUrl: v.string(),
    organizationLogin: v.string(),
    repositories: v.array(repositoryInput),
    discoverySummary: v.any(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const organizationLogin = args.organizationLogin.trim().toLowerCase();
    const suppliedName = args.name.trim();
    const name = (suppliedName.length >= 2 ? suppliedName : organizationLogin).slice(0, 100);
    if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(organizationLogin)) throw new Error("GitHub organization login is invalid");
    if (!args.repositories.length) throw new Error("The organization has no repositories selected for analysis");
    let dao = await ctx.db.query("daos").withIndex("by_organization_login", (q: any) => q.eq("organizationLogin", organizationLogin)).unique();
    if (!dao) {
      const daoId = await ctx.db.insert("daos", {
        name,
        organizationUrl: args.organizationUrl,
        organizationLogin,
        discoverySummary: args.discoverySummary,
        createdAt: args.now,
        updatedAt: args.now,
      });
      dao = await ctx.db.get(daoId);
    } else {
      await ctx.db.patch(dao._id, {
        name,
        organizationUrl: args.organizationUrl,
        discoverySummary: args.discoverySummary,
        updatedAt: args.now,
      });
      dao = await ctx.db.get(dao._id);
    }
    if (!dao) throw new Error("DAO workspace could not be created");
    const discoveryKey = `organization:${organizationLogin}`;
    const selectedUrls = new Set(args.repositories.map((repository) => normalizedGithubUrl(repository.repoUrl)));
    const priorSources = await ctx.db.query("evidenceSources").withIndex("by_dao", (q: any) => q.eq("daoId", dao._id)).collect();
    for (const source of priorSources) {
      if (source.discoveredFrom === discoveryKey && !selectedUrls.has(source.normalizedUrl)) {
        await ctx.db.patch(source._id, { enabled: false, updatedAt: args.now });
      }
    }
    await upsertRepositorySources(ctx, dao._id, args.repositories, args.now, "system", discoveryKey);
    const result = await createRunForDao(ctx, dao, args.now, undefined, `Discovered repositories from ${args.organizationUrl}`);
    return { ...result, discoverySummary: args.discoverySummary };
  },
});

export const listDaos = query({
  args: {},
  handler: async (ctx) => {
    const daos = await ctx.db.query("daos").order("desc").take(100);
    return await Promise.all(daos.map(async (dao) => {
      const [sources, latestRun, activeGraphSnapshot] = await Promise.all([
        ctx.db.query("evidenceSources").withIndex("by_dao", (q: any) => q.eq("daoId", dao._id)).collect(),
        dao.latestRunId ? ctx.db.get(dao.latestRunId) : null,
        activeGraphForDao(ctx, dao),
      ]);
      return { ...dao, sourceCount: sources.filter((source: any) => source.enabled).length, latestRun, activeGraphSnapshot };
    }));
  },
});

export const getDao = query({
  args: { daoId: v.id("daos") },
  handler: async (ctx, { daoId }) => {
    const dao = await ctx.db.get(daoId);
    if (!dao) return null;
    const [sources, runs, activeGraphSnapshot] = await Promise.all([
      ctx.db.query("evidenceSources").withIndex("by_dao", (q: any) => q.eq("daoId", daoId)).collect(),
      ctx.db.query("daoRuns").withIndex("by_dao", (q: any) => q.eq("daoId", daoId)).collect(),
      activeGraphForDao(ctx, dao),
    ]);
    return {
      dao,
      sources: sources.sort((left: any, right: any) => left.repoUrl.localeCompare(right.repoUrl)),
      runs: runs.sort((left: any, right: any) => (right.revision ?? 0) - (left.revision ?? 0) || right.createdAt - left.createdAt),
      activeGraphSnapshot,
    };
  },
});

export const addRepositories = mutation({
  args: { token: v.string(), daoId: v.id("daos"), repositories: v.array(repositoryInput), now: v.number() },
  handler: async (ctx, { token, daoId, repositories, now }) => {
    requireServiceToken(token);
    const dao = await ctx.db.get(daoId);
    if (!dao) throw new Error("DAO was not found");
    if (!repositories.length) throw new Error("Provide at least one repository");
    const sources = await upsertRepositorySources(ctx, daoId, repositories, now);
    await ctx.db.patch(daoId, { updatedAt: now });
    return { daoId, sourceIds: sources.map((source: any) => source._id), sourceCount: sources.length };
  },
});

export const createForDao = mutation({
  args: { token: v.string(), daoId: v.id("daos"), sourceIds: v.optional(v.array(v.id("evidenceSources"))), now: v.number() },
  handler: async (ctx, { token, daoId, sourceIds, now }) => {
    requireServiceToken(token);
    const dao = await ctx.db.get(daoId);
    if (!dao) throw new Error("DAO was not found");
    return await createRunForDao(ctx, dao, now, sourceIds);
  },
});

export const analyzeDao = mutation({
  args: { token: v.string(), daoId: v.id("daos"), repositories: v.optional(v.array(repositoryInput)), now: v.number() },
  handler: async (ctx, { token, daoId, repositories, now }) => {
    requireServiceToken(token);
    const dao = await ctx.db.get(daoId);
    if (!dao) throw new Error("DAO was not found");
    if (repositories?.length) await upsertRepositorySources(ctx, daoId, repositories, now);
    return await createRunForDao(ctx, dao, now);
  },
});

export const create = mutation({
  args: { token: v.string(), repoUrl: v.string(), now: v.number() },
  handler: async (ctx, { token, repoUrl, now }) => {
    requireServiceToken(token);
    const existingDao = await ctx.db
      .query("daos")
      .withIndex("by_repo_url", (q) => q.eq("repoUrl", repoUrl))
      .unique();
    const daoId = existingDao
      ? existingDao._id
      : await ctx.db.insert("daos", {
          name: repoName(repoUrl),
          repoUrl,
          createdAt: now,
          updatedAt: now,
        });

    const dao = await ctx.db.get(daoId);
    const normalizedUrl = normalizedGithubUrl(repoUrl);
    let source = await ctx.db.query("evidenceSources").withIndex("by_dao_and_url", (q: any) => q.eq("daoId", daoId).eq("normalizedUrl", normalizedUrl)).unique();
    if (!source) {
      const evidenceSourceId = await ctx.db.insert("evidenceSources", {
        daoId,
        kind: "repository",
        role: "contract_source",
        repoUrl,
        normalizedUrl,
        enabled: true,
        createdBy: "user",
        createdAt: now,
        updatedAt: now,
      });
      source = await ctx.db.get(evidenceSourceId);
    }
    if (!source) throw new Error("Primary repository evidence source could not be created");
    const enabledEvidenceSources = (await ctx.db.query("evidenceSources").withIndex("by_dao", (q: any) => q.eq("daoId", daoId)).collect()).filter((item: any) => item.enabled);
    const runSources = enabledEvidenceSources.map((item: any) => {
      const isPrimary = normalizedGithubUrl(item.repoUrl) === normalizedUrl;
      return {
        evidenceSourceId: item._id,
        role: (isPrimary ? "contract_source" : item.role) as RepositoryRole,
        repoUrl: item.repoUrl,
        isPrimary,
      };
    });
    const priorRuns = await ctx.db.query("daoRuns").withIndex("by_dao", (q: any) => q.eq("daoId", daoId)).collect();
    const runId = await insertRun(ctx, {
      dao,
      sources: runSources,
      now,
      revision: priorRuns.length + 1,
    });
    return { daoId, runId };
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const runs = await ctx.db.query("daoRuns").withIndex("by_updated_at").order("desc").take(30);
    return await Promise.all(
      runs.map(async (run) => ({
        ...run,
        dao: await ctx.db.get(run.daoId),
      })),
    );
  },
});

export const get = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (!run) return null;
    const [dao, phases, events, artifacts, manifest, sources] = await Promise.all([
      ctx.db.get(run.daoId),
      ctx.db.query("runPhases").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("runEvents").withIndex("by_run_and_sequence", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("artifacts").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
      ctx.db.query("manifests").withIndex("by_run", (q) => q.eq("runId", runId)).unique(),
      ctx.db.query("runEvidenceSources").withIndex("by_run", (q) => q.eq("runId", runId)).collect(),
    ]);
    return {
      run,
      dao,
      phases: phases.sort((a, b) => PHASES.indexOf(a.name) - PHASES.indexOf(b.name)),
      events,
      artifacts,
      manifest,
      sources: sources.length ? sources.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.repoUrl.localeCompare(b.repoUrl)) : [{
        runId,
        daoId: run.daoId,
        role: "contract_source",
        repoUrl: run.repoUrl,
        commitSha: run.commitSha,
        workspaceKey: workspaceKey(run.repoUrl),
        isPrimary: true,
        legacy: true,
      }],
    };
  },
});

export const addRepositoryAndCreateSuccessor = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    repoUrl: v.string(),
    role: repositoryRole,
    discoveredFrom: v.optional(v.string()),
    createdBy: v.union(v.literal("user"), v.literal("agent"), v.literal("system")),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const parent = await ctx.db.get(args.runId);
    if (!parent) throw new Error("DAO analysis run was not found");
    const dao = await ctx.db.get(parent.daoId);
    if (!dao) throw new Error("DAO was not found");
    const normalizedUrl = normalizedGithubUrl(args.repoUrl);
    let evidenceSource = await ctx.db.query("evidenceSources").withIndex("by_dao_and_url", (q: any) => q.eq("daoId", parent.daoId).eq("normalizedUrl", normalizedUrl)).unique();
    if (!evidenceSource) {
      const evidenceSourceId = await ctx.db.insert("evidenceSources", {
        daoId: parent.daoId,
        kind: "repository",
        role: args.role,
        repoUrl: args.repoUrl,
        normalizedUrl,
        enabled: true,
        discoveredFrom: args.discoveredFrom,
        createdBy: args.createdBy,
        createdAt: args.now,
        updatedAt: args.now,
      });
      evidenceSource = await ctx.db.get(evidenceSourceId);
    } else if (!evidenceSource.enabled || evidenceSource.role === "unknown") {
      await ctx.db.patch(evidenceSource._id, { enabled: true, role: args.role, updatedAt: args.now });
      evidenceSource = await ctx.db.get(evidenceSource._id);
    }
    if (!evidenceSource) throw new Error("Repository evidence source could not be created");
    const parentRunSources = await ctx.db.query("runEvidenceSources").withIndex("by_run", (q) => q.eq("runId", parent._id)).collect();
    const primaryRepoUrl = parentRunSources.find((source: any) => source.isPrimary)?.repoUrl ?? parent.repoUrl ?? dao.repoUrl;
    if (!primaryRepoUrl) throw new Error("The parent run has no primary repository source");
    const primaryNormalizedUrl = normalizedGithubUrl(primaryRepoUrl);
    let primaryEvidenceSource = await ctx.db.query("evidenceSources").withIndex("by_dao_and_url", (q: any) => q.eq("daoId", parent.daoId).eq("normalizedUrl", primaryNormalizedUrl)).unique();
    if (!primaryEvidenceSource) {
      const primaryEvidenceSourceId = await ctx.db.insert("evidenceSources", {
        daoId: parent.daoId,
        kind: "repository",
        role: "contract_source",
        repoUrl: primaryRepoUrl,
        normalizedUrl: primaryNormalizedUrl,
        enabled: true,
        discoveredFrom: `Backfilled from legacy run ${parent._id}`,
        createdBy: "system",
        createdAt: args.now,
        updatedAt: args.now,
      });
      primaryEvidenceSource = await ctx.db.get(primaryEvidenceSourceId);
    }
    if (!primaryEvidenceSource) throw new Error("Primary repository evidence source could not be created");
    const activeSources = await ctx.db.query("evidenceSources").withIndex("by_dao", (q: any) => q.eq("daoId", parent.daoId)).collect();
    const enabledSources = activeSources.filter((source: any) => source.enabled);
    const sources = enabledSources.map((source: any) => {
      const isPrimary = normalizedGithubUrl(source.repoUrl) === primaryNormalizedUrl;
      const parentSource = parentRunSources.find((item) => normalizedGithubUrl(item.repoUrl) === normalizedGithubUrl(source.repoUrl));
      return {
        evidenceSourceId: source._id,
        role: (isPrimary ? "contract_source" : source.role) as RepositoryRole,
        repoUrl: source.repoUrl,
        commitSha: parentSource?.commitSha,
        isPrimary,
      };
    });
    if (!sources.some((source) => source.isPrimary) && sources.length) sources[0].isPrimary = true;
    const newRunId = await insertRun(ctx, {
      dao,
      sources,
      now: args.now,
      parentRunId: parent._id,
      revision: (parent.revision ?? 1) + 1,
      revisionReason: `Added ${args.role} repository ${args.repoUrl}`,
    });
    return { daoId: parent.daoId, evidenceSourceId: evidenceSource._id, runId: newRunId, sourceCount: sources.length };
  },
});

export const createSuccessor = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    reason: v.string(),
    createdBy: v.union(v.literal("user"), v.literal("agent"), v.literal("system")),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const parent = await ctx.db.get(args.runId);
    if (!parent) throw new Error("DAO analysis run was not found");
    const dao = await ctx.db.get(parent.daoId);
    if (!dao) throw new Error("DAO was not found");
    let runSources = await ctx.db.query("runEvidenceSources").withIndex("by_run", (q) => q.eq("runId", parent._id)).collect();
    if (runSources.length === 0) {
      const normalizedUrl = normalizedGithubUrl(parent.repoUrl);
      let evidenceSource = await ctx.db.query("evidenceSources").withIndex("by_dao_and_url", (q: any) => q.eq("daoId", parent.daoId).eq("normalizedUrl", normalizedUrl)).unique();
      if (!evidenceSource) {
        const evidenceSourceId = await ctx.db.insert("evidenceSources", {
          daoId: parent.daoId,
          kind: "repository",
          role: "contract_source",
          repoUrl: parent.repoUrl,
          normalizedUrl,
          enabled: true,
          discoveredFrom: `Backfilled from legacy run ${parent._id}`,
          createdBy: "system",
          createdAt: args.now,
          updatedAt: args.now,
        });
        evidenceSource = await ctx.db.get(evidenceSourceId);
      }
      if (!evidenceSource) throw new Error("Primary repository evidence source could not be created");
      runSources = [{
        evidenceSourceId: evidenceSource._id,
        role: "contract_source",
        repoUrl: parent.repoUrl,
        commitSha: parent.commitSha,
        isPrimary: true,
      }] as any;
    }
    const sources = runSources.map((source: any) => ({
      evidenceSourceId: source.evidenceSourceId,
      role: source.role as RepositoryRole,
      repoUrl: source.repoUrl,
      commitSha: source.commitSha,
      isPrimary: source.isPrimary,
    }));
    const runId = await insertRun(ctx, {
      dao,
      sources,
      now: args.now,
      parentRunId: parent._id,
      revision: (parent.revision ?? 1) + 1,
      revisionReason: args.reason.trim().slice(0, 500) || `Re-verify run ${parent._id}`,
      reuseParentEvidence: true,
    });
    return { daoId: parent.daoId, runId, parentRunId: parent._id, sourceCount: sources.length, createdBy: args.createdBy };
  },
});

export const updateSourcePins = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    sources: v.array(v.object({ workspaceKey: v.string(), commitSha: v.string() })),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    const rows = await ctx.db.query("runEvidenceSources").withIndex("by_run", (q) => q.eq("runId", args.runId)).collect();
    for (const source of args.sources) {
      const row = rows.find((item) => item.workspaceKey === source.workspaceKey);
      if (row) await ctx.db.patch(row._id, { commitSha: source.commitSha, updatedAt: args.now });
    }
  },
});

export const clearAll = internalMutation({
  args: {},
  handler: async (ctx) => {
    const tableNames = [
      "daoLearnings",
      "learningProposals",
      "adminFeedbackEvents",
      "adminInputRequests",
      "dashboards",
      "messages",
      "conversations",
      "rpcSecretStaging",
      "rpcProviders",
      "manifests",
      "graphUncertainties",
      "graphJobs",
      "graphEdges",
      "graphNodes",
      "graphSnapshots",
      "artifacts",
      "runEvidenceSources",
      "runEvents",
      "runPhases",
      "daoRuns",
      "evidenceSources",
      "daos",
    ] as const;
    const deleted: Record<string, number> = {};

    for (const tableName of tableNames) {
      const documents = await ctx.db.query(tableName).collect();
      await Promise.all(documents.map((document) => ctx.db.delete(document._id)));
      deleted[tableName] = documents.length;
    }

    return deleted;
  },
});

export const previousManifest = query({
  args: { runId: v.id("daoRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (!run) return null;
    const manifests = await ctx.db
      .query("manifests")
      .withIndex("by_dao", (q) => q.eq("daoId", run.daoId))
      .collect();
    const previous = manifests
      .filter((manifest) => manifest.runId !== runId && manifest.createdAt < run.createdAt)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    return previous?.manifest ?? null;
  },
});

export const claimNext = mutation({
  args: {
    token: v.string(),
    workerId: v.string(),
    now: v.number(),
    leaseMs: v.number(),
    activeRunIds: v.optional(v.array(v.id("daoRuns"))),
  },
  handler: async (ctx, { token, workerId, now, leaseMs, activeRunIds = [] }) => {
    requireServiceToken(token);
    const active = new Set(activeRunIds);
    const queued = await ctx.db
      .query("daoRuns")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .order("asc")
      .first();
    const running = queued
      ? []
      : await ctx.db.query("daoRuns").withIndex("by_status", (q) => q.eq("status", "running")).collect();
    const ownedRunning = running.find((run) => run.workerId === workerId && !active.has(run._id));
    const staleRunning = running.find((run) => (run.leaseExpiresAt ?? 0) < now && !active.has(run._id));
    const run = queued ?? ownedRunning ?? staleRunning;
    if (!run) return null;

    await ctx.db.patch(run._id, {
      status: "running",
      workerId,
      leaseExpiresAt: now + leaseMs,
      attempt: run.attempt + 1,
      startedAt: run.startedAt ?? now,
      updatedAt: now,
      error: undefined,
    });
    await appendEvent(ctx, run, {
      kind: "info",
      phase: run.currentPhase,
      message: queued ? "Analysis worker started" : "Analysis run resumed after an interrupted worker",
      now,
    });
    return await ctx.db.get(run._id);
  },
});

export const heartbeat = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    now: v.number(),
    leaseMs: v.number(),
  },
  handler: async (ctx, { token, runId, workerId, now, leaseMs }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run || run.workerId !== workerId || run.status !== "running") return false;
    await ctx.db.patch(runId, { leaseExpiresAt: now + leaseMs, updatedAt: now });
    return true;
  },
});

export const updateRun = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    now: v.number(),
    commitSha: v.optional(v.string()),
    chainIds: v.optional(v.array(v.number())),
    observedAtBlocks: v.optional(
      v.array(v.object({
        chainId: v.number(),
        blockNumber: v.number(),
        blockHash: v.optional(v.string()),
        rpcProviderId: v.optional(v.string()),
        rpcProviderKind: v.optional(v.string()),
        rpcEndpointHost: v.optional(v.string()),
      })),
    ),
    executionPlan: v.optional(v.any()),
    warnings: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    const patch: Record<string, unknown> = { updatedAt: args.now };
    for (const key of ["commitSha", "chainIds", "observedAtBlocks", "executionPlan", "warnings"] as const) {
      if (args[key] !== undefined) patch[key] = args[key];
    }
    await ctx.db.patch(args.runId, patch);
  },
});

export const setPhase = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    phase: phaseName,
    status: phaseStatus,
    now: v.number(),
    inputHash: v.optional(v.string()),
    outputArtifactId: v.optional(v.id("artifacts")),
    warnings: v.optional(v.array(v.string())),
    error: v.optional(v.string()),
    progress: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    const phase = await ctx.db
      .query("runPhases")
      .withIndex("by_run_and_name", (q) => q.eq("runId", args.runId).eq("name", args.phase))
      .unique();
    if (!phase) throw new Error(`Missing phase row: ${args.phase}`);

    const patch: Record<string, unknown> = {
      status: args.status,
      updatedAt: args.now,
      attempt: args.status === "running" ? phase.attempt + 1 : phase.attempt,
    };
    if (args.status === "running") {
      patch.startedAt = args.now;
      patch.completedAt = undefined;
      patch.error = undefined;
    }
    if (["completed", "skipped", "failed"].includes(args.status)) patch.completedAt = args.now;
    for (const key of ["inputHash", "outputArtifactId", "warnings", "error"] as const) {
      if (args[key] !== undefined) patch[key] = args[key];
    }
    await ctx.db.patch(phase._id, patch);

    const completedPhases =
      args.status === "completed" && !run.completedPhases.includes(args.phase)
        ? [...run.completedPhases, args.phase]
        : run.completedPhases;
    await ctx.db.patch(args.runId, {
      currentPhase: args.phase,
      completedPhases,
      progress: Math.max(run.progress, args.progress),
      updatedAt: args.now,
    });
  },
});

export const addEvent = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    kind: eventKind,
    phase: v.optional(phaseName),
    message: v.string(),
    payload: v.optional(v.any()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    await appendEvent(ctx, run, args);
  },
});

export const addArtifact = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    phase: phaseName,
    kind: v.string(),
    contentHash: v.string(),
    relativePath: v.string(),
    mimeType: v.string(),
    size: v.number(),
    schemaVersion: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    return await ctx.db.insert("artifacts", {
      runId: args.runId,
      phase: args.phase,
      kind: args.kind,
      contentHash: args.contentHash,
      relativePath: args.relativePath,
      mimeType: args.mimeType,
      size: args.size,
      schemaVersion: args.schemaVersion,
      createdAt: args.now,
    });
  },
});

export const complete = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    manifestVersion: v.string(),
    manifest: v.any(),
    reportMarkdown: v.string(),
    contentHash: v.string(),
    warnings: v.array(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) throw new Error("Run lease is not owned by this worker");
    const manifestId = await ctx.db.insert("manifests", {
      daoId: run.daoId,
      runId: args.runId,
      manifestVersion: args.manifestVersion,
      manifest: args.manifest,
      reportMarkdown: args.reportMarkdown,
      contentHash: args.contentHash,
      createdAt: args.now,
    });
    await ctx.db.patch(args.runId, {
      status: "completed",
      progress: 100,
      warnings: args.warnings,
      leaseExpiresAt: undefined,
      completedAt: args.now,
      updatedAt: args.now,
    });
    await ctx.db.patch(run.daoId, { latestManifestId: manifestId, latestRunId: args.runId, updatedAt: args.now });
    await appendEvent(ctx, run, {
      kind: "success",
      phase: "assembly",
      message: "DAO manifest and report are ready",
      payload: { manifestId },
      now: args.now,
    });
    return manifestId;
  },
});

export const fail = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    workerId: v.string(),
    error: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.workerId !== args.workerId) return;
    await ctx.db.patch(args.runId, {
      status: "failed",
      error: args.error,
      leaseExpiresAt: undefined,
      completedAt: args.now,
      updatedAt: args.now,
    });
    await appendEvent(ctx, run, { kind: "error", phase: run.currentPhase, message: args.error, now: args.now });
  },
});

export const retry = mutation({
  args: { token: v.string(), runId: v.id("daoRuns"), now: v.number() },
  handler: async (ctx, { token, runId, now }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run || !["failed", "cancelled", "waiting_for_input"].includes(run.status)) {
      throw new Error("Only interrupted runs can be retried");
    }
    await ctx.db.patch(runId, {
      status: "queued",
      error: undefined,
      inputRequest: undefined,
      workerId: undefined,
      leaseExpiresAt: undefined,
      completedAt: undefined,
      updatedAt: now,
    });
    await appendEvent(ctx, run, { kind: "info", message: "Analysis run queued for retry", now });
  },
});

export const recordSystemRepair = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    repairId: v.string(),
    kind: eventKind,
    message: v.string(),
    payload: v.optional(v.any()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run) throw new Error("Unknown repair run");
    await appendEvent(ctx, run, { kind: args.kind, phase: run.currentPhase, message: args.message, payload: { repairId: args.repairId, ...(args.payload ?? {}) }, now: args.now });
  },
});

export const beginSystemRepair = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    repairId: v.string(),
    failureSignature: v.string(),
    strategyVersion: v.string(),
    component: v.string(),
    fromPhase: phaseName,
    attemptLimit: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "failed") throw new Error("System repair requires a persisted failed run");
    const events = await ctx.db.query("runEvents").withIndex("by_run", (q) => q.eq("runId", args.runId)).collect();
    const starts = events.filter((event) => event.message === "System repair started" && event.payload?.failureSignature === args.failureSignature);
    const latest = starts.at(-1);
    if (latest) {
      const latestRepairId = latest.payload?.repairId;
      const terminal = events.some((event) => event.payload?.repairId === latestRepairId && ["System repair failed", "System repair candidate tested and deployed"].includes(event.message));
      if (!terminal) return { accepted: false, reason: "matching repair is already in progress", attempts: starts.length };
    }
    if (!Number.isSafeInteger(args.attemptLimit) || args.attemptLimit < 1 || starts.length >= args.attemptLimit) {
      return { accepted: false, reason: "repair attempt limit reached", attempts: starts.length };
    }
    await appendEvent(ctx, run, {
      kind: "info",
      phase: run.currentPhase,
      message: "System repair started",
      payload: { repairId: args.repairId, failureSignature: args.failureSignature, strategyVersion: args.strategyVersion, component: args.component, fromPhase: args.fromPhase, attempt: starts.length + 1 },
      now: args.now,
    });
    return { accepted: true, attempts: starts.length + 1 };
  },
});

export const resumeAfterSystemRepair = mutation({
  args: {
    token: v.string(),
    runId: v.id("daoRuns"),
    repairId: v.string(),
    fromPhase: phaseName,
    now: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceToken(args.token);
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "failed") throw new Error("System repair can resume only a failed run");
    const policy = repairCheckpointPolicy(args.fromPhase);
    const phases = await ctx.db.query("runPhases").withIndex("by_run", (q) => q.eq("runId", args.runId)).collect();
    for (const phase of phases) {
      if (!policy.invalidatedPhases.includes(phase.name)) continue;
      await ctx.db.patch(phase._id, {
        status: "pending",
        inputHash: undefined,
        outputArtifactId: undefined,
        error: undefined,
        warnings: [],
        startedAt: undefined,
        completedAt: undefined,
        updatedAt: args.now,
      });
    }
    await ctx.db.patch(args.runId, {
      status: "queued",
      currentPhase: args.fromPhase,
      completedPhases: run.completedPhases.filter((phase: string) => policy.retainedPhases.includes(phase)),
      progress: policy.progress,
      error: undefined,
      inputRequest: undefined,
      workerId: undefined,
      leaseExpiresAt: undefined,
      completedAt: undefined,
      attempt: run.attempt + 1,
      ...(args.fromPhase === "intake" ? { commitSha: undefined, chainIds: [], observedAtBlocks: undefined, executionPlan: undefined } : {}),
      updatedAt: args.now,
    });
    await appendEvent(ctx, run, {
      kind: "success",
      phase: args.fromPhase,
      message: `System repair ${args.repairId} deployed; invalidated ${policy.invalidatedPhases.join(", ")} and queued a new attempt`,
      payload: { repairId: args.repairId, fromPhase: args.fromPhase, invalidatedPhases: policy.invalidatedPhases },
      now: args.now,
    });
    return policy;
  },
});

export const rebuildGraph = mutation({
  args: { token: v.string(), runId: v.id("daoRuns"), now: v.number() },
  handler: async (ctx, { token, runId, now }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run || !["completed", "failed", "cancelled"].includes(run.status)) {
      throw new Error("Knowledge graph rebuild requires an inactive run");
    }

    const graphPhase = await ctx.db
      .query("runPhases")
      .withIndex("by_run_and_name", (q) => q.eq("runId", runId).eq("name", "graph"))
      .unique();
    if (graphPhase) {
      await ctx.db.patch(graphPhase._id, {
        status: "pending",
        error: undefined,
        outputArtifactId: undefined,
        completedAt: undefined,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("runPhases", {
        runId,
        name: "graph",
        status: "pending",
        attempt: 0,
        warnings: [],
        updatedAt: now,
      });
    }

    const assemblyPhase = await ctx.db
      .query("runPhases")
      .withIndex("by_run_and_name", (q) => q.eq("runId", runId).eq("name", "assembly"))
      .unique();
    if (assemblyPhase) {
      await ctx.db.patch(assemblyPhase._id, {
        status: "pending",
        error: undefined,
        outputArtifactId: undefined,
        completedAt: undefined,
        updatedAt: now,
      });
    }

    const oldManifest = await ctx.db.query("manifests").withIndex("by_run", (q) => q.eq("runId", runId)).unique();
    if (oldManifest) await ctx.db.delete(oldManifest._id);
    await ctx.db.patch(runId, {
      status: "queued",
      currentPhase: "graph",
      completedPhases: run.completedPhases.filter((phase: string) => !["graph", "assembly"].includes(phase)),
      progress: Math.min(run.progress, Math.round((PHASES.indexOf("graph") / PHASES.length) * 100)),
      error: undefined,
      workerId: undefined,
      leaseExpiresAt: undefined,
      completedAt: undefined,
      updatedAt: now,
    });
    await ctx.db.patch(run.daoId, { latestManifestId: undefined, updatedAt: now });
    await appendEvent(ctx, run, { kind: "info", phase: "graph", message: "Knowledge graph build queued", now });
  },
});

export const cancel = mutation({
  args: { token: v.string(), runId: v.id("daoRuns"), now: v.number() },
  handler: async (ctx, { token, runId, now }) => {
    requireServiceToken(token);
    const run = await ctx.db.get(runId);
    if (!run || !["queued", "running", "waiting_for_input"].includes(run.status)) {
      throw new Error("Only active runs can be cancelled");
    }
    await ctx.db.patch(runId, {
      status: "cancelled",
      workerId: undefined,
      leaseExpiresAt: undefined,
      completedAt: now,
      updatedAt: now,
    });
    await appendEvent(ctx, run, { kind: "warning", phase: run.currentPhase, message: "Analysis run cancelled", now });
  },
});
