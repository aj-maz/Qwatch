import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { Activity, AlertTriangle, CheckCircle2, Clock3, LoaderCircle } from "lucide-react";

import type { Doc } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

const PHASES = ["intake", "graph", "extraction", "resolution", "matching", "facts", "interpretation", "assembly"] as const;
const GRAPH_CONCURRENCY = 2;
const STALLED_AFTER_MS = 10 * 60_000;

const phaseLabels: Record<string, string> = {
  intake: "Repository intake",
  graph: "Knowledge graph",
  extraction: "Scope & route planning",
  resolution: "On-chain resolution",
  matching: "Bytecode matching",
  facts: "Fact extraction",
  interpretation: "Agent interpretation",
  assembly: "Manifest assembly",
};

type Coverage = {
  activeSourceCount: number;
  selectedForAnalysisCount: number;
  omittedCount: number;
};

type AnalysisHealthReportProps = {
  run: Doc<"daoRuns">;
  phases: Doc<"runPhases">[];
  sourceCount: number;
  coverage?: Coverage;
};

function elapsedLabel(milliseconds: number) {
  const minutes = Math.max(0, Math.floor(milliseconds / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m ago` : `${hours}h ago`;
}

function durationLabel(minutes: number) {
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `~${Math.ceil(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = Math.ceil(minutes % 60);
  return remainder ? `~${hours}h ${remainder}m` : `~${hours}h`;
}

function graphJobLabel(job: Doc<"graphJobs">) {
  const scope = job.scope as { kind?: string; workspaceKey?: string; partition?: number; partitionCount?: number } | undefined;
  if (scope?.kind === "protocol_integration") return "Protocol integration";
  const repository = scope?.workspaceKey?.replace("--", "/") ?? "Repository enrichment";
  const partitionCount = Number(scope?.partitionCount ?? 1);
  return partitionCount > 1 ? `${repository} · part ${Number(scope?.partition ?? 0) + 1}/${partitionCount}` : repository;
}

export function AnalysisHealthReport({ run, phases, sourceCount, coverage }: AnalysisHealthReportProps) {
  const graphJobs = useQuery(api.knowledgeGraph.listJobs, { runId: run._id });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(interval);
  }, []);

  const report = useMemo(() => {
    const jobs = graphJobs ?? [];
    const counts = { pending: 0, running: 0, completed: 0, failed: 0 };
    const knownPartitions = new Map<string, number>();

    for (const job of jobs) {
      counts[job.status] += 1;
      const scope = job.scope as { kind?: string; workspaceKey?: string; partitionCount?: number } | undefined;
      if (scope?.kind === "repository_revision" && scope.workspaceKey) {
        knownPartitions.set(scope.workspaceKey, Math.max(knownPartitions.get(scope.workspaceKey) ?? 1, Number(scope.partitionCount ?? 1)));
      }
    }

    const extraPartitions = [...knownPartitions.values()].reduce((total, count) => total + Math.max(0, count - 1), 0);
    const expectedJobs = Math.max(jobs.length, sourceCount ? sourceCount + extraPartitions + 1 : jobs.length);
    const terminalJobs = counts.completed + counts.failed;
    const graphFraction = expectedJobs ? Math.min(1, terminalJobs / expectedJobs) : 0;
    const graphPhase = phases.find((phase) => phase.name === "graph");
    const graphPhaseIndex = PHASES.indexOf("graph");
    const derivedProgress = graphPhase?.status === "running"
      ? Math.floor(((graphPhaseIndex + graphFraction) / PHASES.length) * 100)
      : graphPhase?.status === "completed"
        ? Math.round(((graphPhaseIndex + 1) / PHASES.length) * 100)
        : 0;
    const displayedProgress = Math.max(run.progress, derivedProgress);
    const completedDurations = jobs
      .filter((job) => job.status === "completed" && job.completedAt)
      .map((job) => ((job.completedAt ?? job.updatedAt) - job.createdAt) / 60_000)
      .filter((duration) => duration >= 0);
    const averageJobMinutes = completedDurations.length
      ? completedDurations.reduce((total, duration) => total + duration, 0) / completedDurations.length
      : null;
    const remainingJobs = Math.max(0, expectedJobs - terminalJobs);
    const etaMinutes = graphPhase?.status === "running" && averageJobMinutes
      ? (remainingJobs * averageJobMinutes) / GRAPH_CONCURRENCY
      : null;
    const latestGraphActivity = jobs.reduce((latest, job) => Math.max(latest, job.updatedAt), 0);
    const latestActivity = Math.max(run.updatedAt, latestGraphActivity);
    const graphIdleMs = latestGraphActivity ? now - latestGraphActivity : 0;
    const stalled = graphPhase?.status === "running" && jobs.length > 0 && graphIdleMs > STALLED_AFTER_MS;
    const runningJobs = jobs.filter((job) => job.status === "running");
    const failedJobs = jobs.filter((job) => job.status === "failed");

    const health = run.status === "failed"
      ? { label: "Blocked", tone: "red" }
      : run.status === "cancelled"
        ? { label: "Cancelled", tone: "muted" }
        : stalled
          ? { label: "Possibly stalled", tone: "amber" }
          : failedJobs.length > 0 && run.status === "running"
            ? { label: "Active with gaps", tone: "amber" }
            : run.status === "completed"
              ? { label: "Healthy", tone: "green" }
              : run.status === "queued"
                ? { label: "Queued", tone: "muted" }
                : { label: "Active", tone: "green" };

    return {
      counts,
      displayedProgress,
      etaMinutes,
      expectedJobs,
      failedJobs,
      graphFraction,
      graphPhase,
      health,
      latestActivity,
      runningJobs,
      showGraphProgress: jobs.length > 0 || (graphPhase?.status !== undefined && graphPhase.status !== "pending"),
      terminalJobs,
    };
  }, [graphJobs, now, phases, run.progress, run.status, run.updatedAt, sourceCount]);

  const currentPhase = run.currentPhase ? phaseLabels[run.currentPhase] ?? run.currentPhase : run.status === "queued" ? "Waiting for a worker" : "Preparing analysis";

  return (
    <section className="mt-3 rounded-xl border border-border bg-background/80 p-3" aria-label="Live analysis health">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            <Activity className="size-3" /> Live analysis health
          </div>
          <p className="mt-1 truncate text-xs font-medium">{currentPhase}</p>
        </div>
        <span className={cn(
          "shrink-0 rounded-full px-2 py-1 text-[9px] font-medium",
          report.health.tone === "green" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
          report.health.tone === "amber" && "bg-amber-500/10 text-amber-700 dark:text-amber-300",
          report.health.tone === "red" && "bg-red-500/10 text-red-700 dark:text-red-300",
          report.health.tone === "muted" && "bg-muted text-muted-foreground",
        )}>{report.health.label}</span>
      </div>

      <div className="mt-3 flex items-center justify-between text-[10px] text-muted-foreground">
        <span>Overall progress</span>
        <span className="font-mono text-foreground">{report.displayedProgress}%</span>
      </div>
      <Progress className="mt-1.5 h-1.5" value={report.displayedProgress} aria-label={`${report.displayedProgress}% complete`} />

      {report.showGraphProgress && report.expectedJobs > 0 ? (
        <div className="mt-3 rounded-lg bg-muted/55 p-2.5">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="font-medium">Graph enrichment</span>
            <span className="font-mono text-muted-foreground">{report.terminalJobs}/{report.expectedJobs}</span>
          </div>
          <Progress className="mt-1.5 h-1" value={report.graphFraction * 100} aria-label={`${report.terminalJobs} of ${report.expectedJobs} graph jobs processed`} />
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div><p className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">{report.counts.completed}</p><p className="text-[9px] text-muted-foreground">complete</p></div>
            <div><p className="font-mono text-xs font-semibold text-primary">{report.counts.running}</p><p className="text-[9px] text-muted-foreground">running</p></div>
            <div><p className={cn("font-mono text-xs font-semibold", report.counts.failed ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{report.counts.failed}</p><p className="text-[9px] text-muted-foreground">failed</p></div>
          </div>
        </div>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><Clock3 className="size-2.5" /> Updated {elapsedLabel(now - report.latestActivity)}</span>
        {report.etaMinutes !== null && report.terminalJobs < report.expectedJobs ? <span>Phase ETA {durationLabel(report.etaMinutes)}</span> : null}
        {coverage ? <span>Coverage {coverage.selectedForAnalysisCount}/{coverage.activeSourceCount} repos</span> : null}
      </div>

      {report.runningJobs.length ? (
        <div className="mt-2 space-y-1">
          {report.runningJobs.slice(0, GRAPH_CONCURRENCY).map((job) => (
            <div key={job._id} className="flex min-w-0 items-center gap-1.5 text-[9px] text-muted-foreground">
              <LoaderCircle className="size-2.5 shrink-0 animate-spin text-primary" />
              <span className="truncate">{graphJobLabel(job)}</span>
              <span className="ml-auto shrink-0 font-mono">{elapsedLabel(now - job.createdAt).replace(" ago", "")}</span>
            </div>
          ))}
        </div>
      ) : null}

      {report.failedJobs.length ? (
        <details className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-2">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[9px] font-medium text-amber-800 dark:text-amber-200">
            <AlertTriangle className="size-3" /> {report.failedJobs.length} enrichment {report.failedJobs.length === 1 ? "gap" : "gaps"}
          </summary>
          <div className="mt-2 space-y-2">
            {report.failedJobs.slice(0, 5).map((job) => (
              <div key={job._id} className="text-[9px] leading-4">
                <p className="truncate font-medium">{graphJobLabel(job)}</p>
                <p className="text-muted-foreground">{job.error ?? "The enrichment job did not return a usable result."}</p>
              </div>
            ))}
          </div>
        </details>
      ) : run.status === "completed" ? (
        <div className="mt-2 flex items-center gap-1.5 text-[9px] text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3" /> Analysis completed without graph-job gaps.</div>
      ) : null}

      {coverage?.omittedCount ? <p className="mt-2 text-[9px] leading-4 text-amber-700 dark:text-amber-300">Coverage warning: {coverage.omittedCount} active repositories are outside this run.</p> : null}
    </section>
  );
}
