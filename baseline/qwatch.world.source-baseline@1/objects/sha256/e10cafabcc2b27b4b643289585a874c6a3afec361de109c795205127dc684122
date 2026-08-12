import { AlertTriangle, FileSearch, Lightbulb, ShieldCheck } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type Highlight = {
  topic: string;
  finding: string;
  whyItMatters?: string;
  confidence?: number;
  evidence?: string;
};

type Caveat = {
  statement: string;
  confidence?: number;
  evidence?: string;
};

type StructuredAnswer = {
  answer: string;
  answerIsMarkdown: boolean;
  highlights: Highlight[];
  caveats: Caveat[];
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function confidence(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function confidenceLabel(value: number) {
  const percentage = value <= 1 ? value * 100 : value;
  return `${Math.round(Math.max(0, Math.min(100, percentage)))}% confidence`;
}

function parseStructuredAnswer(body: string): StructuredAnswer | null {
  const candidate = body.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!candidate.startsWith("{")) return null;

  try {
    const value = JSON.parse(candidate) as Record<string, unknown>;
    const answerMarkdown = text(value.answerMarkdown);
    const answer = answerMarkdown || text(value.answer ?? value.summary);
    const rawHighlights = Array.isArray(value.highlights) ? value.highlights : Array.isArray(value.findings) ? value.findings : [];
    const rawCaveats = Array.isArray(value.importantCaveats)
      ? value.importantCaveats
      : Array.isArray(value.caveats)
        ? value.caveats
        : [];

    const highlights = rawHighlights.flatMap((entry): Highlight[] => {
      if (!entry || typeof entry !== "object") return [];
      const item = entry as Record<string, unknown>;
      const topic = text(item.topic ?? item.title ?? item.name);
      const finding = text(item.finding ?? item.description ?? item.statement);
      if (!topic && !finding) return [];
      return [{
        topic: topic || "Finding",
        finding,
        whyItMatters: text(item.whyFascinating ?? item.whyItMatters ?? item.impact) || undefined,
        confidence: confidence(item.confidence),
        evidence: text(item.evidenceBasis ?? item.evidence ?? item.source) || undefined,
      }];
    });

    const caveats = rawCaveats.flatMap((entry): Caveat[] => {
      if (typeof entry === "string") return [{ statement: entry }];
      if (!entry || typeof entry !== "object") return [];
      const item = entry as Record<string, unknown>;
      const statement = text(item.statement ?? item.description ?? item.finding);
      if (!statement) return [];
      return [{
        statement,
        confidence: confidence(item.confidence),
        evidence: text(item.evidenceBasis ?? item.evidence ?? item.source) || undefined,
      }];
    });
    const uncertainty = text(value.uncertainty);
    if (uncertainty && !caveats.some((caveat) => caveat.statement === uncertainty)) {
      caveats.push({ statement: uncertainty });
    }

    if (!answer && highlights.length === 0 && caveats.length === 0) return null;
    return { answer, answerIsMarkdown: Boolean(answerMarkdown), highlights, caveats };
  } catch {
    return null;
  }
}

function Evidence({ children }: { children: string }) {
  return (
    <details className="group mt-3 rounded-xl border border-border/70 bg-muted/30 px-3 py-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[11px] font-medium text-muted-foreground">
        <FileSearch className="size-3.5" />
        View supporting evidence
      </summary>
      <p className="mt-2 border-t border-border/60 pt-2 text-xs leading-5 text-muted-foreground">{children}</p>
    </details>
  );
}

function StructuredResponse({ value }: { value: StructuredAnswer }) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        <ShieldCheck className="size-3.5 text-primary" /> Evidence-backed response
      </div>
      {value.answer ? (
        value.answerIsMarkdown
          ? <MarkdownResponse body={value.answer} />
          : <p className="text-[15px] leading-7 text-foreground">{value.answer}</p>
      ) : null}

      {value.highlights.length ? (
        <section>
          <div className="mb-3 flex items-center gap-2">
            <Lightbulb className="size-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Key findings</h3>
          </div>
          <div className="space-y-3">
            {value.highlights.map((highlight, index) => (
              <article key={`${highlight.topic}-${index}`} className="rounded-2xl border border-border bg-background p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                      {index + 1}
                    </span>
                    <h4 className="pt-0.5 text-sm font-semibold leading-5 text-foreground">{highlight.topic}</h4>
                  </div>
                  {highlight.confidence !== undefined ? (
                    <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-medium text-emerald-700">
                      {confidenceLabel(highlight.confidence)}
                    </span>
                  ) : null}
                </div>
                {highlight.finding ? <p className="mt-3 text-sm leading-6 text-foreground/90">{highlight.finding}</p> : null}
                {highlight.whyItMatters ? (
                  <div className="mt-3 rounded-xl border-l-2 border-primary bg-primary/5 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-primary">Why it matters</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{highlight.whyItMatters}</p>
                  </div>
                ) : null}
                {highlight.evidence ? <Evidence>{highlight.evidence}</Evidence> : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {value.caveats.length ? (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-foreground">
          <div className="flex items-center gap-2 text-amber-700">
            <AlertTriangle className="size-4" />
            <h3 className="text-xs font-semibold uppercase tracking-[0.12em]">Important caveats</h3>
          </div>
          <div className="mt-3 space-y-3">
            {value.caveats.map((caveat, index) => (
              <div key={`${caveat.statement}-${index}`} className="border-t border-amber-500/20 pt-3 first:border-0 first:pt-0">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xs leading-5">{caveat.statement}</p>
                  {caveat.confidence !== undefined ? (
                    <span className="shrink-0 rounded-full bg-background/70 px-2 py-0.5 text-[10px] font-medium">
                      {confidenceLabel(caveat.confidence)}
                    </span>
                  ) : null}
                </div>
                {caveat.evidence ? <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Evidence: {caveat.evidence}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function MarkdownResponse({ body }: { body: string }) {
  return (
    <div className="space-y-3 text-sm leading-6">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="mt-5 text-xl font-semibold tracking-tight first:mt-0">{children}</h1>,
          h2: ({ children }) => <h2 className="mt-5 text-lg font-semibold tracking-tight first:mt-0">{children}</h2>,
          h3: ({ children }) => <h3 className="mt-4 text-base font-semibold first:mt-0">{children}</h3>,
          p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
          ul: ({ children }) => <ul className="my-3 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 pl-5">{children}</ol>,
          blockquote: ({ children }) => <blockquote className="my-3 border-l-2 border-primary pl-3 text-muted-foreground">{children}</blockquote>,
          a: ({ children, href }) => <a className="font-medium text-primary underline underline-offset-4" href={href} target="_blank" rel="noreferrer">{children}</a>,
          code: ({ children, className }) => className
            ? <code className="block overflow-x-auto rounded-xl bg-zinc-950 p-3 font-mono text-xs leading-5 text-zinc-100">{children}</code>
            : <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{children}</code>,
          table: ({ children }) => <div className="my-4 overflow-x-auto rounded-xl border border-border"><table className="w-full border-collapse text-left text-xs">{children}</table></div>,
          th: ({ children }) => <th className="border-b border-border bg-muted/60 px-3 py-2 font-semibold">{children}</th>,
          td: ({ children }) => <td className="border-b border-border/60 px-3 py-2 align-top last:border-b-0">{children}</td>,
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}

export function AssistantMessageContent({ body }: { body: string }) {
  const structured = parseStructuredAnswer(body);
  if (structured) return <StructuredResponse value={structured} />;

  return (
    <div>
      <div className="mb-3 flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        <ShieldCheck className="size-3.5 text-primary" /> Evidence-backed response
      </div>
      <MarkdownResponse body={body} />
    </div>
  );
}
