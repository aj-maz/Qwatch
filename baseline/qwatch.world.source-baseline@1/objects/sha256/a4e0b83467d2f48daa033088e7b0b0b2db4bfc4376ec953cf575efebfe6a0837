import { useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import type { Id } from "../../convex/_generated/dataModel";
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronRight,
  Circle,
  Download,
  GitBranch,
  LoaderCircle,
  Minus,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import { AnalysisHealthReport } from "@/components/analysis-health-report";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type BootstrapSidebarProps = {
  selectedDaoId: Id<"daos"> | null;
  selectedRunId: Id<"daoRuns"> | null;
  onSelectDao: (daoId: Id<"daos"> | null) => void;
  onSelectRun: (runId: Id<"daoRuns"> | null) => void;
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
  compact?: boolean;
};

const phaseLabels: Record<string, string> = {
  intake: "Repository intake",
  extraction: "Scope & route planning",
  resolution: "On-chain resolution",
  matching: "Bytecode matching",
  facts: "Fact extraction",
  interpretation: "Agent interpretation",
  graph: "Knowledge graph",
  assembly: "Manifest assembly",
};

function repoLabel(repoUrl: string) {
  try {
    return new URL(repoUrl).pathname.replace(/^\//, "");
  } catch {
    return repoUrl;
  }
}

function PhaseIcon({ status }: { status: string }) {
  if (status === "completed") return <Check className="size-3.5 text-emerald-600" />;
  if (status === "running") return <LoaderCircle className="size-3.5 animate-spin text-primary" />;
  if (status === "failed") return <AlertTriangle className="size-3.5 text-red-600" />;
  if (status === "skipped") return <Minus className="size-3.5 text-amber-600" />;
  return <Circle className="size-3.5 text-muted-foreground/50" />;
}

export function BootstrapSidebar({ selectedDaoId, selectedRunId, onSelectDao, onSelectRun, request, compact = false }: BootstrapSidebarProps) {
  const daos = useQuery(api.daoRuns.listDaos);
  const workspace = useQuery(api.daoRuns.getDao, selectedDaoId ? { daoId: selectedDaoId } : "skip");
  const selected = useQuery(api.daoRuns.get, selectedRunId ? { runId: selectedRunId } : "skip");
  const graph = useQuery(api.knowledgeGraph.getSummaryForDao, selectedDaoId && !compact ? { daoId: selectedDaoId } : "skip");
  const [organizationUrl, setOrganizationUrl] = useState("");
  const [daoName, setDaoName] = useState("");
  const [sourceRepoUrls, setSourceRepoUrls] = useState("");
  const [sourceRole, setSourceRole] = useState("contract_source");
  const [isDiscoveringOrganization, setIsDiscoveringOrganization] = useState(false);
  const [isCreatingDao, setIsCreatingDao] = useState(false);
  const [isSavingRepositories, setIsSavingRepositories] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isBuildingGraph, setIsBuildingGraph] = useState(false);
  const [isReverifying, setIsReverifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pendingRepositories() {
    return [...new Set(sourceRepoUrls.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean))]
      .map((repoUrl) => ({ repoUrl, role: sourceRole }));
  }

  async function discoverOrganization(event: FormEvent) {
    event.preventDefault();
    if (!organizationUrl.trim() || isDiscoveringOrganization) return;
    setIsDiscoveringOrganization(true);
    setError(null);
    try {
      const result = await request<{ daoId: Id<"daos">; runId: Id<"daoRuns"> }>("/daos/from-github-organization", {
        method: "POST",
        body: JSON.stringify({ organizationUrl: organizationUrl.trim() }),
      });
      setOrganizationUrl("");
      onSelectDao(result.daoId);
      onSelectRun(result.runId);
    } catch (discoveryError) {
      setError(discoveryError instanceof Error ? discoveryError.message : "Could not discover the GitHub organization");
    } finally {
      setIsDiscoveringOrganization(false);
    }
  }

  async function createDao(event: FormEvent) {
    event.preventDefault();
    if (!daoName.trim() || isCreatingDao) return;
    setIsCreatingDao(true);
    setError(null);
    try {
      const result = await request<{ daoId: Id<"daos"> }>("/daos", {
        method: "POST",
        body: JSON.stringify({ name: daoName.trim() }),
      });
      setDaoName("");
      onSelectDao(result.daoId);
      onSelectRun(null);
    } catch (creationError) {
      setError(creationError instanceof Error ? creationError.message : "Could not create the DAO");
    } finally {
      setIsCreatingDao(false);
    }
  }

  async function saveRepositories(event: FormEvent) {
    event.preventDefault();
    const repositories = pendingRepositories();
    if (!selectedDaoId || !repositories.length || isSavingRepositories) return;
    setIsSavingRepositories(true);
    setError(null);
    try {
      await request(`/daos/${selectedDaoId}/repositories`, {
        method: "POST",
        body: JSON.stringify({ repositories }),
      });
      setSourceRepoUrls("");
    } catch (sourceError) {
      setError(sourceError instanceof Error ? sourceError.message : "Could not attach repository evidence");
    } finally {
      setIsSavingRepositories(false);
    }
  }

  async function analyzeDao(includePendingRepositories = false) {
    if (!selectedDaoId || isAnalyzing) return;
    const repositories = includePendingRepositories ? pendingRepositories() : [];
    setIsAnalyzing(true);
    setError(null);
    try {
      const result = await request<{ runId: Id<"daoRuns"> }>(`/daos/${selectedDaoId}/analyze`, {
        method: "POST",
        body: JSON.stringify({ repositories }),
      });
      if (repositories.length) setSourceRepoUrls("");
      onSelectRun(result.runId);
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : "Could not start the DAO analysis");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function retryRun() {
    if (!selectedRunId || isRetrying) return;
    setIsRetrying(true);
    setError(null);
    try {
      await request(`/bootstrap/runs/${selectedRunId}/retry`, { method: "POST" });
    } catch (retryError) {
      setError(retryError instanceof Error ? retryError.message : "Could not retry the analysis");
    } finally {
      setIsRetrying(false);
    }
  }

  async function cancelRun() {
    if (!selectedRunId || isCancelling) return;
    setIsCancelling(true);
    setError(null);
    try {
      await request(`/bootstrap/runs/${selectedRunId}/cancel`, { method: "POST" });
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Could not cancel the analysis");
    } finally {
      setIsCancelling(false);
    }
  }

  async function buildGraph() {
    if (!selectedRunId || isBuildingGraph) return;
    setIsBuildingGraph(true);
    setError(null);
    try {
      await request(`/bootstrap/runs/${selectedRunId}/graph/rebuild`, { method: "POST" });
    } catch (graphError) {
      setError(graphError instanceof Error ? graphError.message : "Could not build the knowledge graph");
    } finally {
      setIsBuildingGraph(false);
    }
  }

  async function reverifyRun() {
    if (!selectedRunId || isReverifying) return;
    setIsReverifying(true);
    setError(null);
    try {
      const result = await request<{ runId: Id<"daoRuns"> }>(`/bootstrap/runs/${selectedRunId}/reverify`, {
        method: "POST",
        body: JSON.stringify({ reason: "Re-verify with currently available RPC providers and analysis capabilities" }),
      });
      onSelectRun(result.runId);
    } catch (reverifyError) {
      setError(reverifyError instanceof Error ? reverifyError.message : "Could not create a re-verification run");
    } finally {
      setIsReverifying(false);
    }
  }

  function selectDao(dao: NonNullable<typeof daos>[number]) {
    onSelectDao(dao._id);
    onSelectRun(dao.latestRun?._id ?? null);
  }

  function download(name: string, content: string, type: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <aside className={cn("flex w-full shrink-0 flex-col border-b border-border bg-muted/20 lg:h-svh lg:border-b-0 lg:border-r", compact ? "lg:w-[17rem]" : "lg:w-[22rem]")}>
      <div className={cn("border-b border-border", compact ? "p-4" : "p-5")}>
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-2xl border border-border bg-background shadow-sm">
            <ShieldCheck className="size-5 text-primary" />
          </div>
          <div>
            <h2 className="font-semibold tracking-tight">DAO workspaces</h2>
            {!compact ? <p className="mt-1 text-xs leading-5 text-muted-foreground">Paste a protocol organization. Qwatch discovers its repositories and starts analyzing automatically.</p> : null}
          </div>
        </div>

        {!compact ? (
          <div className="mt-5 space-y-3">
          <form className="space-y-2" onSubmit={discoverOrganization}>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 shadow-sm focus-within:ring-2 focus-within:ring-ring/30">
              <GitBranch className="size-4 shrink-0 text-muted-foreground" />
              <input
                value={organizationUrl}
                onChange={(event) => setOrganizationUrl(event.target.value)}
                placeholder="https://github.com/Uniswap"
                aria-label="GitHub protocol organization"
                className="h-11 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Button type="submit" className="h-9 w-full text-xs" disabled={!organizationUrl.trim() || isDiscoveringOrganization}>
              {isDiscoveringOrganization ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-4" />}
              Discover organization & analyze
            </Button>
          </form>
          <details className="rounded-xl border border-border bg-background/60 px-3 py-2">
            <summary className="cursor-pointer text-[10px] text-muted-foreground">Create an empty DAO manually</summary>
            <form className="mt-2 space-y-2" onSubmit={createDao}>
              <input
                value={daoName}
                onChange={(event) => setDaoName(event.target.value)}
                placeholder="DAO or protocol name"
                aria-label="DAO name"
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs outline-none"
              />
              <Button type="submit" variant="ghost" className="h-8 w-full border border-border text-[10px]" disabled={!daoName.trim() || isCreatingDao}>
                {isCreatingDao ? <LoaderCircle className="size-3 animate-spin" /> : <Plus className="size-3" />} Create empty workspace
              </Button>
            </form>
          </details>
          </div>
        ) : null}
        {error ? <p className="mt-2 text-xs leading-5 text-red-600">{error}</p> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {workspace && !compact ? (
          <section className="border-b border-border p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{workspace.dao.name}</p>
                <p className="mt-1 text-[10px] text-muted-foreground">{workspace.sources.filter((source) => source.enabled).length} repositories · {workspace.runs.length} revisions</p>
                {workspace.dao.organizationUrl ? <a className="mt-1 block truncate text-[10px] text-primary hover:underline" href={workspace.dao.organizationUrl} target="_blank" rel="noreferrer">{workspace.dao.organizationUrl}</a> : null}
              </div>
              {graph ? <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[9px] font-medium text-emerald-700">Graph current</span> : null}
            </div>

            {workspace.dao.discoverySummary ? (
              <div className={cn("mt-3 rounded-xl border p-3 text-[10px] leading-4", workspace.dao.discoverySummary.truncated ? "border-amber-500/20 bg-amber-500/5 text-amber-800 dark:text-amber-200" : "border-emerald-500/20 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200")}>
                Discovered {workspace.dao.discoverySummary.activeSourceCount} active source repositories; selected {workspace.dao.discoverySummary.selectedForAnalysisCount}, including {workspace.dao.discoverySummary.contractCandidateCount} contract candidates.
                {workspace.dao.discoverySummary.omittedCount ? ` ${workspace.dao.discoverySummary.omittedCount} lower-ranked repositories were omitted by the current analysis limit.` : ""}
              </div>
            ) : null}

            <div className="mt-4 rounded-xl border border-border bg-background/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">DAO repositories</p>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[9px] text-muted-foreground">{workspace.sources.filter((source) => source.enabled).length}</span>
              </div>
              {workspace.sources.some((source) => source.enabled) ? (
                <div className="mt-2 space-y-1.5">
                  {workspace.sources.filter((source) => source.enabled).map((source) => (
                    <div key={source._id} className="min-w-0">
                      <p className="truncate text-[11px] font-medium">{repoLabel(source.repoUrl)}</p>
                      <p className="truncate font-mono text-[9px] text-muted-foreground">{source.role.replaceAll("_", " ")}</p>
                    </div>
                  ))}
                </div>
              ) : <p className="mt-2 text-[10px] leading-4 text-muted-foreground">Attach one or more public GitHub repositories to begin.</p>}
              <form className="mt-3 space-y-2" onSubmit={saveRepositories}>
                <textarea
                  value={sourceRepoUrls}
                  onChange={(event) => setSourceRepoUrls(event.target.value)}
                  placeholder={"https://github.com/org/contracts\nhttps://github.com/org/governance"}
                  aria-label="DAO GitHub repositories"
                  rows={3}
                  className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-[11px] leading-4 outline-none focus:ring-2 focus:ring-ring/30"
                />
                <select
                  value={sourceRole}
                  onChange={(event) => setSourceRole(event.target.value)}
                  aria-label="Repository evidence role"
                  className="h-8 w-full rounded-lg border border-border bg-background px-2 text-[10px] outline-none"
                >
                  <option value="contract_source">Contract source</option>
                  <option value="deployment_registry">Deployment registry</option>
                  <option value="subgraph">Subgraph</option>
                  <option value="sdk">SDK</option>
                  <option value="documentation">Documentation</option>
                  <option value="governance">Governance</option>
                  <option value="application">Application</option>
                  <option value="unknown">Other / auto-classify</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <Button type="submit" variant="ghost" className="h-8 border border-border px-2 text-[10px]" disabled={!pendingRepositories().length || isSavingRepositories}>
                    {isSavingRepositories ? <LoaderCircle className="size-3 animate-spin" /> : <GitBranch className="size-3" />} Add sources
                  </Button>
                  <Button type="button" className="h-8 px-2 text-[10px]" onClick={() => analyzeDao(true)} disabled={!pendingRepositories().length || isAnalyzing}>
                    {isAnalyzing ? <LoaderCircle className="size-3 animate-spin" /> : <Play className="size-3" />} Add & analyze
                  </Button>
                </div>
              </form>
              {workspace.sources.some((source) => source.enabled) ? (
                <Button type="button" variant="ghost" className="mt-2 h-8 w-full border border-border text-[10px]" onClick={() => analyzeDao(false)} disabled={isAnalyzing}>
                  {isAnalyzing ? <LoaderCircle className="size-3 animate-spin" /> : <Play className="size-3" />} Analyze current sources
                </Button>
              ) : null}
            </div>

            {graph ? (
              <div className="mt-3 rounded-xl border border-primary/15 bg-primary/5 p-3">
                <p className="text-[10px] font-medium uppercase tracking-wider text-primary">Current DAO graph</p>
                <p className="mt-1 text-xs">{graph.snapshot.nodeCount} nodes · {graph.snapshot.edgeCount} relationships</p>
                <p className="mt-1 text-[10px] text-muted-foreground">Published from revision {workspace.runs.find((run) => run._id === graph.snapshot.runId)?.revision ?? "—"}</p>
              </div>
            ) : null}

            {selected ? (
              <div className="mt-4 border-t border-border pt-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium">Revision {selected.run.revision ?? 1}</p>
                  <span className={cn(
                    "rounded-full px-2 py-1 text-[9px] font-medium capitalize",
                    selected.run.status === "completed" && "bg-emerald-500/10 text-emerald-700",
                    selected.run.status === "failed" && "bg-red-500/10 text-red-700",
                    ["queued", "running"].includes(selected.run.status) && "bg-primary/10 text-primary",
                  )}>{selected.run.status.replaceAll("_", " ")}</span>
                </div>
                <AnalysisHealthReport
                  run={selected.run}
                  phases={selected.phases}
                  sourceCount={selected.sources.length}
                  coverage={workspace.dao.discoverySummary}
                />
                <div className="mt-3 space-y-2">
                  {selected.phases.map((phase) => (
                    <div key={phase._id} className="flex items-center gap-2 text-xs">
                      <PhaseIcon status={phase.status} />
                      <span className={cn("text-muted-foreground", phase.status === "running" && "font-medium text-foreground")}>{phaseLabels[phase.name]}</span>
                    </div>
                  ))}
                </div>
                {selected.run.error ? <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-700">{selected.run.error}</div> : null}
                {["queued", "running", "waiting_for_input"].includes(selected.run.status) ? (
                  <Button type="button" variant="ghost" className="mt-3 h-9 w-full border border-border text-xs" onClick={cancelRun} disabled={isCancelling}>
                    {isCancelling ? <LoaderCircle className="size-3.5 animate-spin" /> : <Square className="size-3.5" />} Cancel run
                  </Button>
                ) : null}
                {["failed", "cancelled", "waiting_for_input"].includes(selected.run.status) ? (
                  <Button type="button" variant="ghost" className="mt-3 h-9 w-full border border-border text-xs" onClick={retryRun} disabled={isRetrying}>
                    <RefreshCw className={cn("size-3.5", isRetrying && "animate-spin")} /> Retry from checkpoint
                  </Button>
                ) : null}
                {["completed", "failed", "cancelled"].includes(selected.run.status) ? (
                  <Button type="button" variant="ghost" className="mt-3 h-9 w-full border border-border text-xs" onClick={reverifyRun} disabled={isReverifying}>
                    <RefreshCw className={cn("size-3.5", isReverifying && "animate-spin")} /> Re-verify
                  </Button>
                ) : null}
                {selected.manifest ? (
                  <details className="mt-3 rounded-xl border border-border bg-background p-3">
                    <summary className="cursor-pointer text-xs font-medium">View run report</summary>
                    <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap font-sans text-[11px] leading-5 text-muted-foreground">{selected.manifest.reportMarkdown}</pre>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Button type="button" variant="ghost" className="h-8 border border-border text-[10px]" onClick={() => download("dao-manifest.json", `${JSON.stringify(selected.manifest?.manifest, null, 2)}\n`, "application/json")}><Download className="size-3" /> Manifest</Button>
                      <Button type="button" variant="ghost" className="h-8 border border-border text-[10px]" onClick={() => download("dao-report.md", selected.manifest?.reportMarkdown ?? "", "text/markdown")}><Download className="size-3" /> Report</Button>
                    </div>
                  </details>
                ) : null}
                {graph === null && selected.run.status === "completed" ? (
                  <Button type="button" variant="ghost" className="mt-3 h-9 w-full border border-border text-xs" onClick={buildGraph} disabled={isBuildingGraph}>
                    {isBuildingGraph ? <LoaderCircle className="size-3.5 animate-spin" /> : <ShieldCheck className="size-3.5" />} Build knowledge graph
                  </Button>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="p-3">
          <p className="px-2 pb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">DAOs</p>
          {daos === undefined ? (
            <div className="grid h-20 place-items-center"><LoaderCircle className="size-4 animate-spin text-muted-foreground" /></div>
          ) : daos.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">Create the first DAO workspace above.</p>
          ) : (
            <div className="space-y-1">
              {daos.map((dao) => (
                <div key={dao._id}>
                  <button
                    type="button"
                    onClick={() => selectDao(dao)}
                    className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted", selectedDaoId === dao._id && "bg-muted")}
                  >
                    <Building2 className="size-3.5 text-primary" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{dao.name}</p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">{dao.sourceCount} sources{dao.latestRun ? ` · rev ${dao.latestRun.revision ?? 1}` : " · not analyzed"}</p>
                    </div>
                    <ChevronRight className="size-3.5 text-muted-foreground" />
                  </button>
                  {selectedDaoId === dao._id && workspace?.runs.length ? (
                    <div className="ml-6 mt-1 space-y-1 border-l border-border pl-2">
                      {workspace.runs.map((run) => (
                        <button key={run._id} type="button" onClick={() => onSelectRun(run._id)} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[10px] text-muted-foreground hover:bg-muted", selectedRunId === run._id && "bg-muted text-foreground")}>
                          <PhaseIcon status={run.status === "completed" ? "completed" : run.status === "failed" ? "failed" : "running"} />
                          <span className="flex-1">Revision {run.revision ?? 1}</span>
                          <span className="capitalize">{run.status.replaceAll("_", " ")}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
