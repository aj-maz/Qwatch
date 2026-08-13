import { useMemo, useState, type ComponentProps, type FormEvent } from "react";
import { useQuery } from "convex/react";
import type { Id } from "../../convex/_generated/dataModel";
import {
  BrainCircuit,
  Check,
  CheckCircle2,
  LayoutDashboard,
  LoaderCircle,
  MessageSquareText,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  UserRoundSearch,
  WandSparkles,
  X,
} from "lucide-react";

import catalog from "../../dashboard/catalog.json";
import { api } from "../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AgentActivityPanel } from "@/components/agent-activity-panel";

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
type FeedbackSchema = {
  required?: string[];
  properties?: Record<string, {
    type: string;
    title?: string;
    enum?: string[];
    format?: string;
  }>;
};
type FeedbackCapability = {
  id: string;
  version: number;
  title: string;
  description: string;
  confirmation: string;
  inputSchema: FeedbackSchema;
};
type Interaction = {
  capability: string;
  target: string;
  presentation: { label: string; description?: string; importance: string };
  collection: { modes: string[]; fields: string[]; agentPrefill: boolean };
};
type DashboardBlock = {
  id: string;
  title: string;
  description?: string;
  component: string;
  interactions: Interaction[];
  layout: { columns: number; order: number; zone?: "primary" | "supporting" | "full"; emphasis?: "high" | "normal" | "quiet" };
  value: unknown;
};
type Target = { kind: string; id: string };
type DecisionContext = {
  category: string;
  whatHappened: string;
  whyItMatters: string;
  decisionQuestion: string;
  recommendedNextStep: string;
  evidence: Array<{ label: string; value: string; mono?: boolean }>;
};
type FeedbackSelection = {
  capabilityId: string;
  target: Target;
  label: string;
  requestId?: Id<"adminInputRequests">;
  context?: DecisionContext;
};
type DashboardPayload = {
  dashboard: null | {
    _id: Id<"dashboards">;
    title: string;
    spec: { summary?: string; intent: { audience: string; objective: string; horizon: string } };
    manifestHash?: string;
  };
  blocks: DashboardBlock[];
  inputRequests: Array<{
    _id: Id<"adminInputRequests">;
    title: string;
    question: string;
    whyNeeded: string;
    priority: string;
    capabilityId: string;
    targetKind: string;
    targetId: string;
    evidenceRefs: string[];
  }>;
  proposals: Array<{
    _id: Id<"learningProposals">;
    kind: string;
    reason: string;
    risk: string;
    status: string;
    proposedChange: unknown;
  }>;
  activeLearnings: Array<{ _id: Id<"daoLearnings">; kind: string; value: unknown }>;
  observedAtBlocks: Array<{ chainId: number; blockNumber: number }>;
};

type BadgeVariant = ComponentProps<typeof Badge>["variant"];

function priorityVariant(priority: unknown): BadgeVariant {
  if (priority === "critical" || priority === "blocking") return "destructive";
  if (priority === "high" || priority === "important") return "default";
  if (priority === "medium") return "secondary";
  return "outline";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asRows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((entry) => entry && typeof entry === "object") as Array<Record<string, unknown>> : [];
}

function decisionContextFor(value: unknown): DecisionContext | undefined {
  const candidate = asRecord(value);
  const evidence = asRows(candidate.evidence)
    .map((entry) => ({
      label: typeof entry.label === "string" ? entry.label : "Evidence",
      value: typeof entry.value === "string" ? entry.value : "",
      mono: entry.mono === true,
    }))
    .filter((entry) => entry.value);
  if (
    typeof candidate.category !== "string"
    || typeof candidate.whatHappened !== "string"
    || typeof candidate.whyItMatters !== "string"
    || typeof candidate.decisionQuestion !== "string"
    || typeof candidate.recommendedNextStep !== "string"
  ) return undefined;
  return {
    category: candidate.category,
    whatHappened: candidate.whatHappened,
    whyItMatters: candidate.whyItMatters,
    decisionQuestion: candidate.decisionQuestion,
    recommendedNextStep: candidate.recommendedNextStep,
    evidence,
  };
}

function capabilityFor(reference: string): FeedbackCapability | null {
  const match = catalog.feedbackCapabilities.find((entry) => `${entry.id}@${entry.version}` === reference);
  return match ? match as unknown as FeedbackCapability : null;
}

function targetFor(interaction: Interaction, block: DashboardBlock, row?: Record<string, unknown>): Target | null {
  if (interaction.target === "$block.id") return { kind: "dashboard_block", id: block.id };
  if (interaction.target === "$item.id" && row) {
    const id = String(row.targetId ?? row.id ?? "");
    const kind = String(row.targetKind ?? "");
    return id && kind ? { kind, id } : null;
  }
  return null;
}

function InteractionMenu({
  block,
  row,
  onSelect,
  label = "Review",
}: {
  block: DashboardBlock;
  row?: Record<string, unknown>;
  onSelect: (selection: FeedbackSelection) => void;
  label?: string;
}) {
  const available = block.interactions.flatMap((interaction) => {
    const target = targetFor(interaction, block, row);
    return target ? [{ interaction, target }] : [];
  });
  const context = decisionContextFor(row?.decisionContext);
  if (!available.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="outline" size="sm">{label}</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        {available.map(({ interaction, target }) => (
          <DropdownMenuItem
            key={`${interaction.capability}-${target.id}`}
            className="flex-col items-start gap-0.5 py-2"
            onSelect={() => onSelect({ capabilityId: interaction.capability, target, label: interaction.presentation.label, context })}
          >
            <span className="font-medium">{interaction.presentation.label}</span>
            {interaction.presentation.description ? <span className="text-muted-foreground text-[11px] leading-4">{interaction.presentation.description}</span> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DecisionBrief({ context, compact = false }: { context: DecisionContext; compact?: boolean }) {
  return (
    <div className={cn("rounded-lg border border-border/80 bg-muted/25", compact ? "p-3" : "mt-3 p-4")}>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{context.category}</p>
      <p className="mt-1.5 text-xs leading-5 text-foreground">{context.whatHappened}</p>
      <div className={cn("mt-3 grid gap-3", !compact && "sm:grid-cols-2")}>
        <div>
          <p className="text-[11px] font-semibold">Why this matters</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{context.whyItMatters}</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold">Decision needed</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{context.decisionQuestion}</p>
        </div>
      </div>
      <div className="mt-3 rounded-md bg-background/80 px-3 py-2.5">
        <p className="text-[11px] font-semibold">Recommended next step</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{context.recommendedNextStep}</p>
      </div>
      {context.evidence.length ? (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground">Show supporting evidence</summary>
          <dl className="mt-2 grid gap-2 border-l border-border pl-3">
            {context.evidence.map((entry, index) => (
              <div key={`${entry.label}-${index}`} className="grid gap-0.5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-3">
                <dt className="text-[10px] font-medium text-muted-foreground">{entry.label}</dt>
                <dd className={cn("break-all text-[11px] leading-4", entry.mono && "font-mono")}>{entry.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}

function AttentionQueue({ block, onSelect }: { block: DashboardBlock; onSelect: (selection: FeedbackSelection) => void }) {
  const rows = asRows(block.value);
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return <EmptyState message="No open attention items match this dashboard." />;
  const visibleRows = expanded ? rows : rows.slice(0, 3);
  return (
    <div>
      <div className="divide-y divide-border/70">
      {visibleRows.map((item, index) => (
        <article key={String(item.id)} className={cn("py-4 first:pt-0 last:pb-0", index === 0 && "mb-1 rounded-lg border p-4 first:pt-4 last:pb-4")}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 gap-3">
              <div className={cn("bg-muted mt-0.5 grid shrink-0 place-items-center rounded-md", index === 0 ? "size-9" : "size-8")}>
                <ShieldAlert className="size-4" />
              </div>
              <div className="min-w-0">
                {index === 0 ? <p className="text-muted-foreground mb-1 text-xs font-medium">Start here</p> : null}
                <h4 className={cn("font-semibold", index === 0 ? "text-base" : "text-sm")}>{String(item.title)}</h4>
                {decisionContextFor(item.decisionContext)
                  ? <DecisionBrief context={decisionContextFor(item.decisionContext)!} />
                  : <p className="mt-1 text-xs leading-5 text-muted-foreground">{String(item.summary)}</p>}
                <div className="mt-3"><InteractionMenu block={block} row={item} onSelect={onSelect} label="Choose response" /></div>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <Badge variant={priorityVariant(item.priority)}>{String(item.priority)}</Badge>
              {item.state !== "open" ? <Badge variant="outline">{String(item.state)}</Badge> : null}
            </div>
          </div>
        </article>
      ))}
      </div>
      {rows.length > 3 ? (
        <Button type="button" variant="link" size="sm" onClick={() => setExpanded((value) => !value)} className="mt-4 px-0">
          {expanded ? "Show only highest priority" : `Show ${rows.length - 3} more items`}
        </Button>
      ) : null}
    </div>
  );
}

function ChangesTimeline({ block, onSelect }: { block: DashboardBlock; onSelect: (selection: FeedbackSelection) => void }) {
  const rows = asRows(block.value);
  if (!rows.length) return <EmptyState message="This is the first compatible baseline or no material changes were detected." />;
  return (
    <div className="space-y-1">
      {rows.map((item, index) => (
        <article key={String(item.id)} className="relative ml-3 border-l border-border pb-5 pl-5 last:pb-0">
          <span className="absolute -left-1.5 top-1 size-3 rounded-full border-2 border-background bg-primary" />
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold capitalize">{String(item.label)}</h4>
            {item.classification ? <Badge variant="secondary">{String(item.classification)}</Badge> : null}
            <span className="text-[9px] text-muted-foreground">#{index + 1}</span>
          </div>
          <p className="mt-1 break-all font-mono text-[10px] leading-4 text-muted-foreground">{String(item.subject)}</p>
          <div className="mt-2"><InteractionMenu block={block} row={item} onSelect={onSelect} /></div>
        </article>
      ))}
    </div>
  );
}

function AuthorityExposure({ block, onSelect }: { block: DashboardBlock; onSelect: (selection: FeedbackSelection) => void }) {
  const value = asRecord(block.value);
  const rows = asRows(value.items);
  if (!rows.length) return <EmptyState message="No current authority holders were resolved from this baseline." />;
  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Metric label="Authority holders" value={Number(value.totalHolders ?? rows.length)} />
        <Metric label="Outside governance" value={Number(value.orphanedCount ?? 0)} warning={Number(value.orphanedCount ?? 0) > 0} />
      </div>
      <div className="space-y-2">
        {rows.map((item) => (
          <article key={String(item.id)} className="border-t border-border/70 py-3 first:border-t-0 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold">{String(item.roleId)}</p>
                <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{String(item.address)}</p>
              </div>
              <Badge variant={item.orphaned ? "destructive" : "secondary"}>{item.orphaned ? "outside governance" : String(item.identity)}</Badge>
            </div>
            <div className="mt-2"><InteractionMenu block={block} row={item} onSelect={onSelect} /></div>
          </article>
        ))}
      </div>
    </div>
  );
}

function VerificationCoverage({ block }: { block: DashboardBlock }) {
  const value = asRecord(block.value);
  const total = Number(value.total ?? 0);
  const fullMatches = Number(value.fullMatches ?? 0);
  const coverage = total ? Math.round((fullMatches / total) * 100) : 0;
  const gaps = asRows(value.gaps);
  const excludedContext = Number(value.excludedContext ?? 0);
  return (
    <div>
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-4xl font-semibold tracking-tight">{coverage}%</p>
          <p className="mt-1 text-xs text-muted-foreground">full repository source matches</p>
        </div>
        <p className="text-xs text-muted-foreground">{fullMatches} of {total}</p>
      </div>
      <Progress value={coverage} className="mt-4" />
      {excludedContext > 0 ? <p className="mt-3 text-[10px] leading-4 text-muted-foreground">{excludedContext} historical, test, operator, external-dependency, or unresolved-chain entries are excluded from this production verification rate.</p> : null}
      {total === 0 ? (
        <p className="mt-4 text-xs leading-5 text-muted-foreground">No deployed contracts were established, so verification coverage is not yet measurable.</p>
      ) : gaps.length ? (
        <div className="mt-4 space-y-2">
          {gaps.slice(0, 8).map((gap) => (
            <div key={String(gap.id)} className="flex items-center justify-between gap-3 border-t border-border/70 py-2.5 text-xs first:border-t-0">
              <span className="min-w-0 truncate">{String(gap.name)}</span>
              <Badge variant="outline">{String(gap.match).replaceAll("_", " ")}</Badge>
            </div>
          ))}
        </div>
      ) : <p className="text-muted-foreground mt-4 text-xs">All discovered contracts fully match repository artifacts.</p>}
    </div>
  );
}

function InputRequestQueue({
  block,
  onSelect,
  onDismiss,
}: {
  block: DashboardBlock;
  onSelect: (selection: FeedbackSelection) => void;
  onDismiss: (requestId: Id<"adminInputRequests">) => Promise<void>;
}) {
  const rows = asRows(block.value);
  if (!rows.length) return <EmptyState message="Qwatch has no open questions for the administrator." />;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {rows.map((item) => (
        <Card key={String(item._id)} className="gap-4 py-4 shadow-none">
          <CardContent className="px-4">
          <div className="flex items-start justify-between gap-3">
            <div className="bg-muted grid size-8 shrink-0 place-items-center rounded-md"><UserRoundSearch className="size-4" /></div>
            <Badge variant={priorityVariant(item.priority)}>{String(item.priority)}</Badge>
          </div>
          <h4 className="mt-3 text-sm font-semibold">{String(item.title)}</h4>
          <p className="mt-1 text-xs leading-5">{String(item.question)}</p>
          <p className="mt-2 text-[10px] leading-4 text-muted-foreground">Why Qwatch asks: {String(item.whyNeeded)}</p>
          <div className="mt-4 flex gap-2">
            <Button
              type="button"
              className="h-8 flex-1 text-xs"
              onClick={() => onSelect({
                capabilityId: String(item.capabilityId),
                target: { kind: String(item.targetKind), id: String(item.targetId) },
                label: String(item.question),
                requestId: String(item._id) as Id<"adminInputRequests">,
              })}
            >
              Answer
            </Button>
            <Button type="button" variant="ghost" className="h-8 px-2 text-xs" onClick={() => onDismiss(String(item._id) as Id<"adminInputRequests">)}><X className="size-3.5" /></Button>
          </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Metric({ label, value, warning = false }: { label: string; value: number; warning?: boolean }) {
  return (
    <Card className="gap-1 py-3 shadow-none">
      <CardContent className="px-3">
        <p className="text-2xl font-semibold">{value}</p>
        <p className="text-muted-foreground mt-1 text-xs">{label}{warning ? " · review" : ""}</p>
      </CardContent>
    </Card>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="text-muted-foreground grid min-h-32 place-items-center rounded-lg border border-dashed px-5 text-center text-sm">
      {message}
    </div>
  );
}

function blockZone(block: DashboardBlock): "primary" | "supporting" | "full" {
  if (block.layout.zone) return block.layout.zone;
  const definition = catalog.components.find((component) => component.id === block.component);
  return (definition?.defaultZone as "primary" | "supporting" | "full" | undefined) ?? "supporting";
}

function blockEmphasis(block: DashboardBlock): "high" | "normal" | "quiet" {
  if (block.layout.emphasis) return block.layout.emphasis;
  const definition = catalog.components.find((component) => component.id === block.component);
  return (definition?.defaultEmphasis as "high" | "normal" | "quiet" | undefined) ?? "normal";
}

function SituationSummary({ blocks, openQuestions }: { blocks: DashboardBlock[]; openQuestions: number }) {
  const attention = blocks.find((block) => block.component === "attention.queue");
  const attentionRows = attention ? asRows(attention.value) : [];
  const activeRows = attentionRows.filter((row) => row.state !== "resolved");
  const urgent = activeRows.filter((row) => row.priority === "critical" || row.priority === "high").length;
  const awaitingReview = activeRows.filter((row) => !row.state || row.state === "open").length;
  const verification = blocks.find((block) => block.component === "verification.coverage");
  const verificationValue = verification ? asRecord(verification.value) : {};
  const verificationTotal = Number(verificationValue.total ?? 0);
  const coverage = verificationTotal ? Math.round((Number(verificationValue.fullMatches ?? 0) / verificationTotal) * 100) : null;
  const title = activeRows.length ? `${activeRows.length} item${activeRows.length === 1 ? "" : "s"} need attention` : "No active concerns";

  return (
    <Card className="mt-6">
      <CardContent className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div>
          <p className="text-muted-foreground text-sm font-medium">Current situation</p>
          <h3 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h3>
          <p className="text-muted-foreground mt-2 max-w-2xl text-sm leading-6">
            {awaitingReview > 0 ? "Start with the highest-priority item below, record the DAO context, then continue down the queue." : "The current queue has been reviewed. Supporting evidence remains available for reference."}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <SituationMetric label="High urgency" value={urgent} alert={urgent > 0} />
          <SituationMetric label="Awaiting review" value={awaitingReview} />
          <SituationMetric label={openQuestions > 0 ? "Admin questions" : "Evidence match"} value={openQuestions > 0 ? openQuestions : coverage === null ? "—" : `${coverage}%`} />
        </div>
      </CardContent>
    </Card>
  );
}

function SituationMetric({ label, value, alert = false }: { label: string; value: number | string; alert?: boolean }) {
  return (
    <Card className="min-w-24 gap-1 py-3 shadow-none sm:min-w-28">
      <CardContent className="px-3 sm:px-4">
        <p className="text-xl font-semibold">{value}</p>
        <p className="text-muted-foreground mt-1 text-xs">{label}{alert ? " · review" : ""}</p>
      </CardContent>
    </Card>
  );
}

function DashboardBlockSection({
  block,
  onSelect,
  onDismiss,
}: {
  block: DashboardBlock;
  onSelect: (selection: FeedbackSelection) => void;
  onDismiss: (requestId: Id<"adminInputRequests">) => Promise<void>;
}) {
  const emphasis = blockEmphasis(block);
  return (
    <Card>
      <CardHeader>
        <CardTitle className={cn(emphasis === "high" && "text-lg")}>{block.title}</CardTitle>
        {block.description ? <CardDescription>{block.description}</CardDescription> : null}
        <CardAction><InteractionMenu block={block} onSelect={onSelect} label="Section" /></CardAction>
      </CardHeader>
      <CardContent>
      {block.component === "attention.queue" ? <AttentionQueue block={block} onSelect={onSelect} /> : null}
      {block.component === "changes.timeline" ? <ChangesTimeline block={block} onSelect={onSelect} /> : null}
      {block.component === "authority.exposure" ? <AuthorityExposure block={block} onSelect={onSelect} /> : null}
      {block.component === "verification.coverage" ? <VerificationCoverage block={block} /> : null}
      {block.component === "input.request.queue" ? <InputRequestQueue block={block} onSelect={onSelect} onDismiss={onDismiss} /> : null}
      </CardContent>
    </Card>
  );
}

function FeedbackDialog({
  selection,
  runId,
  dashboardId,
  conversationId,
  request,
  onConversationCreated,
  onClose,
}: {
  selection: FeedbackSelection;
  runId: Id<"daoRuns">;
  dashboardId: Id<"dashboards">;
  conversationId: Id<"conversations"> | null;
  request: Request;
  onConversationCreated: (conversationId: Id<"conversations">) => void;
  onClose: () => void;
}) {
  const capability = capabilityFor(selection.capabilityId);
  const [values, setValues] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [wasInterpreted, setWasInterpreted] = useState(false);
  const [isInterpreting, setIsInterpreting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!capability) return null;
  const properties = capability.inputSchema.properties ?? {};
  const fields = Object.entries(properties);
  const required = new Set(capability.inputSchema.required ?? []);

  async function interpret() {
    if (!message.trim() || isInterpreting) return;
    setIsInterpreting(true);
    setError(null);
    try {
      const result = await request<{ draft: Record<string, string>; conversationId: Id<"conversations"> }>("/feedback/interpret", {
        method: "POST",
        body: JSON.stringify({
          runId,
          conversationId,
          capabilityId: selection.capabilityId,
          target: selection.target,
          message: message.trim(),
        }),
      });
      setValues((current) => ({ ...current, ...result.draft }));
      setWasInterpreted(true);
      onConversationCreated(result.conversationId);
    } catch (interpretError) {
      setError(interpretError instanceof Error ? interpretError.message : "Could not interpret the feedback");
    } finally {
      setIsInterpreting(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await request("/feedback", {
        method: "POST",
        body: JSON.stringify({
          runId,
          dashboardId,
          requestId: selection.requestId,
          capabilityId: selection.capabilityId,
          targetKind: selection.target.kind,
          targetId: selection.target.id,
          source: wasInterpreted ? "conversation" : "inline",
          value: values,
        }),
      });
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not record the feedback");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{selection.label || capability.title}</DialogTitle>
          <DialogDescription>{capability.description}</DialogDescription>
        </DialogHeader>

        {selection.context ? <DecisionBrief context={selection.context} compact /> : null}

        <Card className="gap-4 py-4 shadow-none">
          <CardHeader className="px-4">
            <CardTitle className="flex items-center gap-2 text-sm"><MessageSquareText className="size-4" /> Tell Qwatch naturally</CardTitle>
          </CardHeader>
          <CardContent className="px-4">
          <Textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Explain what you know, what should change, and why…" />
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={interpret} disabled={!message.trim() || isInterpreting}>
            {isInterpreting ? <LoaderCircle className="size-3.5 animate-spin" /> : <WandSparkles className="size-3.5" />}
            Fill the structured input
          </Button>
          </CardContent>
        </Card>

        <form className="space-y-4" onSubmit={submit}>
          {fields.map(([field, schema]) => (
            <div key={field} className="grid gap-2">
              <Label htmlFor={`feedback-${field}`}>{schema.title ?? field}{required.has(field) ? " *" : ""}</Label>
              {schema.enum ? (
                <Select
                  value={values[field] ?? ""}
                  onValueChange={(value) => setValues((current) => ({ ...current, [field]: value }))}
                >
                  <SelectTrigger id={`feedback-${field}`} className="w-full"><SelectValue placeholder="Select…" /></SelectTrigger>
                  <SelectContent>{schema.enum.map((option) => <SelectItem key={option} value={option}>{option.replaceAll("_", " ")}</SelectItem>)}</SelectContent>
                </Select>
              ) : schema.format === "date-time" ? (
                <Input
                  id={`feedback-${field}`}
                  type="datetime-local"
                  value={values[field]?.slice(0, 16) ?? ""}
                  onChange={(event) => setValues((current) => ({ ...current, [field]: event.target.value ? new Date(event.target.value).toISOString() : "" }))}
                  required={required.has(field)}
                />
              ) : (
                <Textarea
                  id={`feedback-${field}`}
                  value={values[field] ?? ""}
                  onChange={(event) => setValues((current) => ({ ...current, [field]: event.target.value }))}
                  required={required.has(field)}
                />
              )}
            </div>
          ))}
          {error ? <Alert variant="destructive"><AlertTitle>Could not record feedback</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
          {capability.confirmation !== "none" ? (
            <Alert><AlertTitle>Reviewable proposal</AlertTitle><AlertDescription>This creates a reviewable {capability.confirmation === "approval" ? "high-impact" : "durable"} learning proposal. It does not rewrite observed chain evidence.</AlertDescription></Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>{isSubmitting ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />} Record feedback</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DaoDashboard({
  runId,
  conversationId,
  onConversationCreated,
  request,
}: {
  runId: Id<"daoRuns">;
  conversationId: Id<"conversations"> | null;
  onConversationCreated: (conversationId: Id<"conversations">) => void;
  request: Request;
}) {
  const payload = useQuery(api.dashboards.getForRun, { runId }) as DashboardPayload | undefined | null;
  const [objective, setObjective] = useState("Triage the most important security and governance concerns");
  const [isGenerating, setIsGenerating] = useState(false);
  const [selection, setSelection] = useState<FeedbackSelection | null>(null);
  const [busyProposal, setBusyProposal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pendingProposals = useMemo(() => payload?.proposals.filter((proposal) => proposal.status === "pending") ?? [], [payload?.proposals]);

  async function generate() {
    if (isGenerating) return;
    setIsGenerating(true);
    setError(null);
    try {
      const result = await request<{ conversationId: Id<"conversations"> }>("/dashboards/generate", {
        method: "POST",
        body: JSON.stringify({
          runId,
          conversationId,
          intent: { audience: "DAO administrators", objective, horizon: "current baseline" },
        }),
      });
      onConversationCreated(result.conversationId);
    } catch (generateError) {
      setError(generateError instanceof Error ? generateError.message : "Could not generate the dashboard");
    } finally {
      setIsGenerating(false);
    }
  }

  async function reviewProposal(proposalId: string, status: "approved" | "rejected") {
    setBusyProposal(proposalId);
    setError(null);
    try {
      await request(`/learning-proposals/${proposalId}/review`, { method: "POST", body: JSON.stringify({ status }) });
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Could not review the learning proposal");
    } finally {
      setBusyProposal(null);
    }
  }

  async function dismissRequest(requestId: Id<"adminInputRequests">) {
    setError(null);
    try {
      await request(`/admin-input-requests/${requestId}/dismiss`, { method: "POST" });
    } catch (dismissError) {
      setError(dismissError instanceof Error ? dismissError.message : "Could not dismiss the question");
    }
  }

  if (payload === undefined) return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-muted/20 px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <AgentActivityPanel runId={runId} request={request} />
        <div className="grid min-h-32 place-items-center"><LoaderCircle className="size-5 animate-spin text-muted-foreground" /></div>
      </div>
    </section>
  );
  if (!payload?.dashboard) {
    return (
      <section className="min-h-0 flex-1 overflow-y-auto bg-muted/20 px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-7xl space-y-5">
          <AgentActivityPanel runId={runId} request={request} />
          <Card className="mx-auto w-full max-w-xl">
          <CardHeader className="text-center">
            <LayoutDashboard className="mx-auto size-6" />
            <CardTitle className="text-xl">Compose an operational dashboard</CardTitle>
            <CardDescription>Codex will select from Qwatch's validated components, datasets, and admin-feedback capabilities.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
          <div className="grid gap-2 text-left">
            <Label htmlFor="dashboard-objective">What should this dashboard help you do?</Label>
            <Textarea id="dashboard-objective" value={objective} onChange={(event) => setObjective(event.target.value)} />
          </div>
          <Button type="button" className="w-full" onClick={generate} disabled={!objective.trim() || isGenerating}>
            {isGenerating ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            Generate dashboard
          </Button>
          {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
          </CardContent>
          </Card>
        </div>
      </section>
    );
  }

  const orderedBlocks = [...payload.blocks].sort((left, right) => left.layout.order - right.layout.order);
  const fullBlocks = orderedBlocks.filter((block) => blockZone(block) === "full");
  const primaryBlocks = orderedBlocks.filter((block) => blockZone(block) === "primary");
  const supportingBlocks = orderedBlocks.filter((block) => blockZone(block) === "supporting");

  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-muted/20 px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <div className="text-muted-foreground flex items-center gap-2 text-sm"><LayoutDashboard className="size-4" /> Generated dashboard</div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">{payload.dashboard.title}</h2>
            {payload.dashboard.spec.summary ? <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">{payload.dashboard.spec.summary}</p> : null}
            <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-muted-foreground">
              <Badge variant="outline">{payload.dashboard.spec.intent.audience}</Badge>
              <Badge variant="outline">{payload.dashboard.spec.intent.horizon}</Badge>
              {payload.observedAtBlocks.map((block) => <Badge variant="outline" key={`${block.chainId}:${block.blockNumber}`}>chain {block.chainId} · block {block.blockNumber.toLocaleString()}</Badge>)}
            </div>
          </div>
          <Button type="button" variant="outline" className="shrink-0" onClick={generate} disabled={isGenerating}>
            {isGenerating ? <LoaderCircle className="size-4 animate-spin" /> : <WandSparkles className="size-4" />} Regenerate
          </Button>
        </div>

        {error ? <Alert variant="destructive" className="mt-5"><AlertDescription>{error}</AlertDescription></Alert> : null}

        <div className="mt-5"><AgentActivityPanel runId={runId} request={request} /></div>

        <SituationSummary blocks={payload.blocks} openQuestions={payload.inputRequests.length} />

        {fullBlocks.length ? <div className="mt-5 space-y-5">{fullBlocks.map((block) => <DashboardBlockSection key={block.id} block={block} onSelect={setSelection} onDismiss={dismissRequest} />)}</div> : null}

        <div className={cn("mt-5 grid gap-5", supportingBlocks.length > 0 && primaryBlocks.length > 0 && "lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]")}>
          {primaryBlocks.length ? <main className="space-y-5">{primaryBlocks.map((block) => <DashboardBlockSection key={block.id} block={block} onSelect={setSelection} onDismiss={dismissRequest} />)}</main> : null}
          {supportingBlocks.length ? <aside className="space-y-5">{supportingBlocks.map((block) => <DashboardBlockSection key={block.id} block={block} onSelect={setSelection} onDismiss={dismissRequest} />)}</aside> : null}
        </div>

        {pendingProposals.length ? <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><BrainCircuit className="size-4" />What Qwatch learned</CardTitle>
            <CardDescription>Review durable lessons before they influence future dashboards.</CardDescription>
            <CardAction><Badge variant="secondary">{payload.activeLearnings.length} active</Badge></CardAction>
          </CardHeader>
          <CardContent>
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              {pendingProposals.map((proposal) => (
                <Card key={proposal._id} className="gap-4 py-4 shadow-none">
                  <CardContent className="px-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold capitalize">{proposal.kind.replaceAll("_", " ")}</span>
                    <Badge variant={proposal.risk === "high" ? "destructive" : proposal.risk === "medium" ? "secondary" : "outline"}>{proposal.risk} risk</Badge>
                  </div>
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">{proposal.reason}</p>
                  <div className="mt-3 flex gap-2">
                    <Button type="button" className="h-8 flex-1 text-xs" onClick={() => reviewProposal(proposal._id, "approved")} disabled={busyProposal === proposal._id}>{busyProposal === proposal._id ? <LoaderCircle className="size-3.5 animate-spin" /> : <ThumbsUp className="size-3.5" />} Approve</Button>
                    <Button type="button" variant="outline" size="sm" className="flex-1" onClick={() => reviewProposal(proposal._id, "rejected")} disabled={busyProposal === proposal._id}><ThumbsDown className="size-3.5" /> Reject</Button>
                  </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </CardContent>
        </Card> : (
          <div className="mt-6">
            <Separator />
            <div className="text-muted-foreground flex items-center gap-2 py-4 text-sm"><CheckCircle2 className="size-4" /> Learning memory is current · {payload.activeLearnings.length} active · no reviews pending</div>
          </div>
        )}
      </div>

      {selection ? (
        <FeedbackDialog
          selection={selection}
          runId={runId}
          dashboardId={payload.dashboard._id}
          conversationId={conversationId}
          request={request}
          onConversationCreated={onConversationCreated}
          onClose={() => setSelection(null)}
        />
      ) : null}
    </section>
  );
}
