import { useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import type { Id } from "../../convex/_generated/dataModel";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Circle,
  Download,
  GitBranch,
  LoaderCircle,
  Minus,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type BootstrapSidebarProps = {
  selectedRunId: Id<"daoRuns"> | null;
  onSelectRun: (runId: Id<"daoRuns">) => void;
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
};

const phaseLabels: Record<string, string> = {
  intake: "Repository intake",
  extraction: "Scope & route planning",
  resolution: "On-chain resolution",
  matching: "Bytecode matching",
  facts: "Fact extraction",
  interpretation: "Agent interpretation",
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

export function BootstrapSidebar({ selectedRunId, onSelectRun, request }: BootstrapSidebarProps) {
  const runs = useQuery(api.daoRuns.list);
  const selected = useQuery(api.daoRuns.get, selectedRunId ? { runId: selectedRunId } : "skip");
  const [repoUrl, setRepoUrl] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const executionPlan = selected?.run.executionPlan ?? selected?.manifest?.manifest?.run?.execution_plan;

  async function createRun(event: FormEvent) {
    event.preventDefault();
    if (!repoUrl.trim() || isCreating) return;
    setIsCreating(true);
    setError(null);
    try {
      const result = await request<{ runId: Id<"daoRuns"> }>("/bootstrap/runs", {
        method: "POST",
        body: JSON.stringify({ repoUrl: repoUrl.trim() }),
      });
      setRepoUrl("");
      onSelectRun(result.runId);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "Could not start the analysis");
    } finally {
      setIsCreating(false);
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

  function download(name: string, content: string, type: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-border bg-muted/20 lg:h-svh lg:w-[22rem] lg:border-b-0 lg:border-r">
      <div className="border-b border-border p-5">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-2xl border border-border bg-background shadow-sm">
            <ShieldCheck className="size-5 text-primary" />
          </div>
          <div>
            <h2 className="font-semibold tracking-tight">Bootstrapping DAO</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Build a verified security baseline from a smart-contract repository.</p>
          </div>
        </div>

        <form className="mt-5 space-y-2" onSubmit={createRun}>
          <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 shadow-sm focus-within:ring-2 focus-within:ring-ring/30">
            <GitBranch className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={repoUrl}
              onChange={(event) => setRepoUrl(event.target.value)}
              placeholder="https://github.com/org/contracts"
              aria-label="Smart contract GitHub repository"
              className="h-11 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
          </div>
          <Button type="submit" className="h-9 w-full text-xs" disabled={!repoUrl.trim() || isCreating}>
            {isCreating ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-4" />}
            Start security baseline
          </Button>
        </form>
        {error ? <p className="mt-2 text-xs leading-5 text-red-600">{error}</p> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {selected ? (
          <section className="border-b border-border p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{repoLabel(selected.run.repoUrl)}</p>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                  {selected.run.commitSha ? selected.run.commitSha.slice(0, 12) : "Resolving commit…"}
                </p>
              </div>
              <span
                className={cn(
                  "rounded-full px-2 py-1 text-[10px] font-medium capitalize",
                  selected.run.status === "completed" && "bg-emerald-500/10 text-emerald-700",
                  selected.run.status === "failed" && "bg-red-500/10 text-red-700",
                  ["queued", "running"].includes(selected.run.status) && "bg-primary/10 text-primary",
                )}
              >
                {selected.run.status.replaceAll("_", " ")}
              </span>
            </div>

            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${selected.run.progress}%` }} />
            </div>
            <p className="mt-1 text-right text-[10px] text-muted-foreground">{selected.run.progress}%</p>

            {executionPlan ? (
              <div className="mt-4 rounded-xl border border-primary/15 bg-primary/5 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-primary">Agent route</p>
                  <span className="rounded-full bg-background px-2 py-0.5 text-[9px] font-medium text-muted-foreground">
                    {Math.round((executionPlan.repositoryAssessment?.confidence ?? 0) * 100)}% confidence
                  </span>
                </div>
                <p className="mt-1 text-xs font-medium capitalize">{String(executionPlan.repositoryAssessment?.kind ?? "unknown").replaceAll("_", " ")}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {Object.entries(executionPlan.decisions ?? {}).map(([capability, decision]) => (
                    <span key={capability} className={cn("rounded-full px-2 py-0.5 text-[9px]", decision === "run" ? "bg-emerald-500/10 text-emerald-700" : "bg-amber-500/10 text-amber-700")}>{capability}: {String(decision)}</span>
                  ))}
                </div>
                {executionPlan.agentRationale ? <p className="mt-2 line-clamp-3 text-[10px] leading-4 text-muted-foreground">{executionPlan.agentRationale}</p> : null}
              </div>
            ) : null}

            <div className="mt-4 space-y-2">
              {selected.phases.map((phase) => (
                <div key={phase._id} className="flex items-center gap-2 text-xs">
                  <PhaseIcon status={phase.status} />
                  <span className={cn("text-muted-foreground", phase.status === "running" && "font-medium text-foreground")}>
                    {phaseLabels[phase.name]}
                  </span>
                </div>
              ))}
            </div>

            {selected.run.error ? (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-700">
                {selected.run.error}
              </div>
            ) : null}
            {["queued", "running", "waiting_for_input"].includes(selected.run.status) ? (
              <Button type="button" variant="ghost" className="mt-3 h-9 w-full border border-border text-xs" onClick={cancelRun} disabled={isCancelling}>
                {isCancelling ? <LoaderCircle className="size-3.5 animate-spin" /> : <Square className="size-3.5" />}
                Cancel run
              </Button>
            ) : null}
            {["failed", "cancelled", "waiting_for_input"].includes(selected.run.status) ? (
              <Button type="button" variant="ghost" className="mt-3 h-9 w-full border border-border text-xs" onClick={retryRun} disabled={isRetrying}>
                <RefreshCw className={cn("size-3.5", isRetrying && "animate-spin")} />
                Retry from checkpoint
              </Button>
            ) : null}

            {selected.events.length ? (
              <div className="mt-5">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Latest activity</p>
                <div className="mt-2 space-y-2 border-l border-border pl-3">
                  {selected.events.slice(-5).map((event) => (
                    <p key={event._id} className={cn("text-[11px] leading-4 text-muted-foreground", event.kind === "error" && "text-red-600")}>
                      {event.message}
                    </p>
                  ))}
                </div>
              </div>
            ) : null}

            {selected.manifest ? (
              <details className="mt-5 rounded-xl border border-border bg-background p-3">
                <summary className="cursor-pointer text-xs font-medium">View run report</summary>
                <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap font-sans text-[11px] leading-5 text-muted-foreground">
                  {selected.manifest.reportMarkdown}
                </pre>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Button type="button" variant="ghost" className="h-8 border border-border text-[10px]" onClick={() => download("dao-manifest.json", `${JSON.stringify(selected.manifest?.manifest, null, 2)}\n`, "application/json")}>
                    <Download className="size-3" /> Manifest
                  </Button>
                  <Button type="button" variant="ghost" className="h-8 border border-border text-[10px]" onClick={() => download("dao-report.md", selected.manifest?.reportMarkdown ?? "", "text/markdown")}>
                    <Download className="size-3" /> Report
                  </Button>
                </div>
              </details>
            ) : null}
          </section>
        ) : null}

        <section className="p-3">
          <p className="px-2 pb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Analysis runs</p>
          {runs === undefined ? (
            <div className="grid h-20 place-items-center"><LoaderCircle className="size-4 animate-spin text-muted-foreground" /></div>
          ) : runs.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">Submit a repository to create the first DAO baseline.</p>
          ) : (
            <div className="space-y-1">
              {runs.map((run) => (
                <button
                  key={run._id}
                  type="button"
                  onClick={() => onSelectRun(run._id)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted",
                    selectedRunId === run._id && "bg-muted",
                  )}
                >
                  <PhaseIcon status={run.status === "completed" ? "completed" : run.status === "failed" ? "failed" : "running"} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{repoLabel(run.repoUrl)}</p>
                    <p className="mt-0.5 text-[10px] capitalize text-muted-foreground">{run.status.replaceAll("_", " ")} · {run.progress}%</p>
                  </div>
                  <ChevronRight className="size-3.5 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
