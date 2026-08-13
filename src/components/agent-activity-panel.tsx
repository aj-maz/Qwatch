import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  GitBranch,
  LoaderCircle,
  Radio,
  Wrench,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
type AgentToolActivity = {
  itemId?: string;
  type?: string;
  server?: string;
  tool?: string;
  status?: string;
  durationMs?: number;
};
type AgentRunActivity = {
  agentRunId: string;
  parentAgentRunId: string | null;
  rootAgentRunId: string;
  taskKind: string;
  profileVersion: string;
  modelTier: string;
  resolvedModel: string;
  reasoningEffort: string;
  status: string;
  startedAt: string;
  checkpointedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  toolLineage: AgentToolActivity[];
};
type AgentActivityPayload = {
  generatedAt: string;
  run: {
    status: string;
    currentPhase: string | null;
    progress: number;
    attempt: number;
    updatedAt: number;
  };
  phases: Array<{
    name: string;
    status: string;
    attempt: number;
    startedAt: number | null;
    completedAt: number | null;
    updatedAt: number;
  }>;
  events: Array<{
    sequence: number;
    kind: string;
    phase: string | null;
    message: string;
    createdAt: number;
  }>;
  agents: AgentRunActivity[];
};

function words(value: string | null | undefined) {
  return (value ?? "unknown").replace(/^qwatch\.agent\./, "").replace(/@\d+$/, "").replaceAll(/[-_.]/g, " ");
}

function elapsed(ms: number) {
  if (ms < 1_000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 60_000) return `${Math.round(ms / 1_000)}s`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1_000)}s`;
  return `${Math.floor(ms / 3_600_000)}h ${Math.round((ms % 3_600_000) / 60_000)}m`;
}

function timeAgo(timestamp: number, now: number) {
  const delta = Math.max(0, now - timestamp);
  if (delta < 5_000) return "just now";
  if (delta < 60_000) return `${Math.floor(delta / 1_000)}s ago`;
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
  return new Date(timestamp).toLocaleDateString();
}

function statusIcon(status: string, className?: string) {
  if (status === "running" || status === "queued") return <LoaderCircle className={cn("animate-spin text-blue-500", className)} />;
  if (status === "completed") return <CheckCircle2 className={cn("text-emerald-500", className)} />;
  if (status === "failed" || status === "escalated" || status === "interrupted") return <CircleAlert className={cn("text-destructive", className)} />;
  return <Clock3 className={cn("text-muted-foreground", className)} />;
}

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "failed" || status === "escalated" || status === "interrupted") return "destructive";
  if (status === "running") return "default";
  if (status === "completed") return "secondary";
  return "outline";
}

function latestAgentActivity(agent: AgentRunActivity) {
  const tool = agent.toolLineage.at(-1);
  if (tool) return `${tool.status === "completed" ? "Used" : "Using"} ${words(tool.tool ?? tool.type)}`;
  if (agent.status === "completed") return `Completed ${words(agent.taskKind)}`;
  if (["failed", "escalated", "interrupted"].includes(agent.status)) return `${words(agent.status)} during ${words(agent.taskKind)}`;
  return `Working on ${words(agent.taskKind)}`;
}

function orderedAgents(agents: AgentRunActivity[]) {
  const byParent = new Map<string, AgentRunActivity[]>();
  const byId = new Map(agents.map((agent) => [agent.agentRunId, agent]));
  const roots: AgentRunActivity[] = [];
  for (const agent of agents) {
    if (!agent.parentAgentRunId || !byId.has(agent.parentAgentRunId)) roots.push(agent);
    else byParent.set(agent.parentAgentRunId, [...(byParent.get(agent.parentAgentRunId) ?? []), agent]);
  }
  const result: Array<{ agent: AgentRunActivity; depth: number }> = [];
  const visit = (agent: AgentRunActivity, depth: number) => {
    result.push({ agent, depth });
    for (const child of byParent.get(agent.agentRunId) ?? []) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  return result;
}

function AgentRow({ agent, depth, now }: { agent: AgentRunActivity; depth: number; now: number }) {
  const latestTool = agent.toolLineage.at(-1);
  const activeAt = Date.parse(agent.completedAt ?? agent.checkpointedAt ?? agent.startedAt);
  const duration = agent.durationMs ?? Math.max(0, now - Date.parse(agent.startedAt));
  return (
    <div className="relative rounded-lg border bg-background/70 p-3" style={{ marginLeft: `${Math.min(depth, 3) * 18}px` }}>
      {depth > 0 ? <GitBranch className="absolute -left-4 top-4 size-3.5 text-muted-foreground" aria-hidden="true" /> : null}
      <div className="flex items-start gap-3">
        <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full border bg-muted/50">
          {statusIcon(agent.status, "size-4")}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold">{depth > 0 ? "Sub-agent" : "Main agent"}</span>
            <span className="truncate text-xs capitalize text-muted-foreground">{words(agent.profileVersion)}</span>
            <Badge variant={statusVariant(agent.status)} className="h-5 text-[9px] capitalize">{agent.status}</Badge>
          </div>
          <p className="mt-1 truncate text-xs capitalize">{latestAgentActivity(agent)}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
            <span className="capitalize">{words(agent.taskKind)}</span>
            <span>{agent.modelTier} · {agent.reasoningEffort}</span>
            <span>{elapsed(duration)}</span>
            <span>{timeAgo(activeAt, now)}</span>
          </div>
          {latestTool ? (
            <div className="mt-2 flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1.5 text-[10px] text-muted-foreground">
              <Wrench className="size-3 shrink-0" />
              <span className="truncate capitalize">{words(latestTool.server)} / {words(latestTool.tool ?? latestTool.type)}</span>
              {typeof latestTool.durationMs === "number" ? <span className="ml-auto shrink-0">{elapsed(latestTool.durationMs)}</span> : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function AgentActivityPanel({ runId, request }: { runId: string; request: Request }) {
  const [payload, setPayload] = useState<AgentActivityPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const next = await request<AgentActivityPayload>(`/bootstrap/runs/${encodeURIComponent(runId)}/agent-activity`);
        if (!disposed) {
          setPayload(next);
          setError(null);
        }
      } catch (loadError) {
        if (!disposed) setError(loadError instanceof Error ? loadError.message : "Agent activity is temporarily unavailable");
      } finally {
        if (!disposed) timer = setTimeout(load, 3_000);
      }
    };
    void load();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [request, runId]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  const agents = useMemo(() => orderedAgents(payload?.agents ?? []).slice(0, 24), [payload?.agents]);
  const events = useMemo(() => [...(payload?.events ?? [])].reverse().slice(0, 14), [payload?.events]);
  const currentPhase = payload?.run.currentPhase ?? payload?.phases.find((phase) => phase.status === "running")?.name ?? null;
  const activeCount = payload?.agents.filter((agent) => agent.status === "running").length ?? 0;

  return (
    <Card className="overflow-hidden border-border/80 bg-background shadow-sm">
      <CardHeader className="border-b bg-muted/20">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base"><Activity className="size-4" /> Agent activity</CardTitle>
            <CardDescription className="mt-1.5">Live operational stages for the pipeline, main agents, and delegated sub-agents.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {activeCount > 0 && ["queued", "running", "waiting_for_input"].includes(payload?.run.status ?? "") ? <Badge className="gap-1.5"><Radio className="size-3 animate-pulse" /> {activeCount} active</Badge> : null}
            {activeCount > 0 && !["queued", "running", "waiting_for_input"].includes(payload?.run.status ?? "") ? <Badge variant="outline">{activeCount} unfinished agent records</Badge> : null}
            {payload ? <Badge variant="outline">Updated {timeAgo(Date.parse(payload.generatedAt), now)}</Badge> : <Badge variant="outline"><LoaderCircle className="size-3 animate-spin" /> Connecting</Badge>}
          </div>
        </div>
        {payload ? (
          <div className="mt-4 grid gap-3 rounded-lg border bg-background/80 p-3 sm:grid-cols-[minmax(0,1fr)_7rem] sm:items-center">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {statusIcon(payload.run.status, "size-4")}
                <span className="font-semibold capitalize">{currentPhase ? `${words(currentPhase)} stage` : `${words(payload.run.status)} run`}</span>
                <Badge variant={statusVariant(payload.run.status)} className="h-5 text-[9px] capitalize">{payload.run.status}</Badge>
                <span className="text-[10px] text-muted-foreground">attempt {payload.run.attempt}</span>
              </div>
              <Progress className="mt-2 h-1.5" value={payload.run.progress} />
            </div>
            <div className="text-left sm:text-right">
              <p className="text-lg font-semibold tabular-nums">{Math.round(payload.run.progress)}%</p>
              <p className="text-[10px] text-muted-foreground">pipeline progress</p>
            </div>
          </div>
        ) : null}
        {error ? (
          <div className={cn("mt-3 flex items-center gap-2 rounded-md border px-3 py-2 text-xs", payload ? "text-amber-700 dark:text-amber-300" : "text-destructive")}>
            <CircleAlert className="size-3.5 shrink-0" />
            {payload ? "Live refresh is reconnecting; the last durable snapshot remains visible." : error}
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-0 p-0 lg:grid-cols-2">
        <section className="min-w-0 border-b p-4 lg:border-b-0 lg:border-r" aria-label="Agent runs">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-xs font-semibold"><Bot className="size-3.5" /> Main and sub-agents</h3>
            <span className="text-[10px] text-muted-foreground">{payload?.agents.length ?? 0} recorded</span>
          </div>
          <div className="max-h-[28rem] space-y-2 overflow-y-auto pr-1">
            {!payload ? (
              <div className="grid min-h-32 place-items-center text-xs text-muted-foreground"><LoaderCircle className="size-4 animate-spin" /></div>
            ) : agents.length ? agents.map(({ agent, depth }) => <AgentRow key={agent.agentRunId} agent={agent} depth={depth} now={now} />) : (
              <div className="rounded-lg border border-dashed p-5 text-center text-xs leading-5 text-muted-foreground">No AgentRuns have been recorded for this run yet. Pipeline events will still appear beside this panel.</div>
            )}
          </div>
        </section>
        <section className="min-w-0 p-4" aria-label="Recent pipeline log">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-xs font-semibold"><Radio className="size-3.5" /> Recent pipeline log</h3>
            <span className="text-[10px] text-muted-foreground">durable events</span>
          </div>
          <div className="max-h-[28rem] overflow-y-auto pr-1">
            {!payload ? (
              <div className="grid min-h-32 place-items-center text-xs text-muted-foreground"><LoaderCircle className="size-4 animate-spin" /></div>
            ) : events.length ? (
              <ol className="space-y-0">
                {events.map((event, index) => (
                  <li key={event.sequence} className="relative flex gap-3 pb-4 last:pb-0">
                    {index < events.length - 1 ? <span className="absolute left-[7px] top-4 h-[calc(100%-0.5rem)] w-px bg-border" /> : null}
                    <span className={cn("relative mt-1.5 size-3.5 shrink-0 rounded-full border-2 border-background", event.kind === "error" ? "bg-destructive" : event.kind === "warning" || event.kind === "needs_input" ? "bg-amber-500" : event.kind === "success" ? "bg-emerald-500" : "bg-blue-500")} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs leading-5">{event.message}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                        {event.phase ? <span className="capitalize">{words(event.phase)}</span> : null}
                        {event.phase ? <ChevronRight className="size-2.5" /> : null}
                        <span>{timeAgo(event.createdAt, now)}</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">No pipeline events have been recorded yet.</div>
            )}
          </div>
        </section>
      </CardContent>
      <div className="border-t bg-muted/20 px-4 py-2.5 text-[10px] leading-4 text-muted-foreground">
        This view shows redacted operational telemetry only. Private reasoning, prompts, credentials, and raw tool input/output are never included.
      </div>
    </Card>
  );
}
