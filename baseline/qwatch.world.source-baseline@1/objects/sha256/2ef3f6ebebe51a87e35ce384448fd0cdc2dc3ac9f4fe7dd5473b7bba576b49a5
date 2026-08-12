import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useQuery } from "convex/react";
import type { Id } from "../../convex/_generated/dataModel";
import {
  Bot,
  Braces,
  CircleDot,
  Focus,
  LoaderCircle,
  Maximize2,
  Network,
  Search,
  Send,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import { AssistantMessageContent } from "@/components/message-content";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type GraphNode = {
  key: string;
  kind: string;
  label: string;
  summary?: string;
  confidence: number;
  origin: "deterministic" | "agent";
  evidence: Array<Record<string, unknown>>;
  properties?: Record<string, unknown>;
};

type GraphEdge = {
  key: string;
  fromKey: string;
  toKey: string;
  relation: string;
  label?: string;
  confidence: number;
  origin: "deterministic" | "agent";
  evidence: Array<Record<string, unknown>>;
  properties?: Record<string, unknown>;
};

type GraphData = { nodes: GraphNode[]; edges: GraphEdge[] };

type AgentGraphAnswer = {
  answerMarkdown: string;
  threadId: string;
  conversationId: Id<"conversations">;
  suggestedQuery: string | null;
  graph: GraphData;
};

type GraphExplorerProps = {
  daoId: Id<"daos">;
  conversationId: Id<"conversations"> | null;
  onConversationCreated: (conversationId: Id<"conversations">) => void;
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
};

type PositionedNode = GraphNode & { x: number; y: number; vx: number; vy: number };
type GraphCanvasHandle = { fit: () => void; zoomIn: () => void; zoomOut: () => void; centerSelected: () => void };

const kindColors: Record<string, string> = {
  protocol: "#f9a8d4",
  contract: "#67e8f9",
  function: "#a5b4fc",
  role: "#fcd34d",
  actor: "#fdba74",
  asset: "#86efac",
  mechanism: "#c4b5fd",
  governance_process: "#f0abfc",
  risk: "#fb7185",
  finding: "#fca5a5",
  external_system: "#7dd3fc",
};

function colorFor(kind: string) {
  return kindColors[kind] ?? "#cbd5e1";
}

function hash(value: string) {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) result = Math.imul(result ^ value.charCodeAt(index), 16777619);
  return Math.abs(result);
}

function shortened(value: string, length = 26) {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

const GraphCanvas = forwardRef<GraphCanvasHandle, {
  data: GraphData;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  onExpand: (key: string) => void;
}>(function GraphCanvas({ data, selectedKey, onSelect, onExpand }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const positionsRef = useRef(new Map<string, PositionedNode>());
  const viewportRef = useRef({ x: 0, y: 0, scale: 1 });
  const frameRef = useRef<number | null>(null);
  const sizeRef = useRef({ width: 900, height: 650 });
  const hoveredRef = useRef<string | null>(null);
  const selectedRef = useRef(selectedKey);

  selectedRef.current = selectedKey;

  function draw() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = sizeRef.current;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      canvas.width = Math.floor(width * ratio);
      canvas.height = Math.floor(height * ratio);
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const viewport = viewportRef.current;
    context.save();
    context.translate(viewport.x, viewport.y);
    context.scale(viewport.scale, viewport.scale);

    const positions = positionsRef.current;
    for (const edge of data.edges) {
      const from = positions.get(edge.fromKey);
      const to = positions.get(edge.toKey);
      if (!from || !to) continue;
      const active = selectedRef.current === from.key || selectedRef.current === to.key;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / distance;
      const uy = dy / distance;
      const startX = from.x + ux * 19;
      const startY = from.y + uy * 19;
      const endX = to.x - ux * 21;
      const endY = to.y - uy * 21;
      context.beginPath();
      context.moveTo(startX, startY);
      context.lineTo(endX, endY);
      context.lineWidth = (active ? 1.8 : 0.8) / viewport.scale;
      context.strokeStyle = active ? "rgba(226,232,240,.9)" : "rgba(148,163,184,.3)";
      context.stroke();
      context.beginPath();
      context.moveTo(endX, endY);
      context.lineTo(endX - ux * 8 + uy * 4, endY - uy * 8 - ux * 4);
      context.lineTo(endX - ux * 8 - uy * 4, endY - uy * 8 + ux * 4);
      context.closePath();
      context.fillStyle = active ? "rgba(226,232,240,.9)" : "rgba(148,163,184,.45)";
      context.fill();
      if (active && viewport.scale > 0.65) {
        const middleX = (startX + endX) / 2;
        const middleY = (startY + endY) / 2;
        context.font = `${10 / viewport.scale}px Inter, sans-serif`;
        context.textAlign = "center";
        context.textBaseline = "bottom";
        context.fillStyle = "rgba(203,213,225,.95)";
        context.fillText(shortened(edge.relation.replaceAll("_", " "), 28), middleX, middleY - 4 / viewport.scale);
      }
    }

    for (const node of positions.values()) {
      const active = selectedRef.current === node.key;
      const hovered = hoveredRef.current === node.key;
      const radius = node.kind === "protocol" ? 25 : node.origin === "agent" ? 21 : 17;
      if (active || hovered) {
        context.beginPath();
        context.arc(node.x, node.y, radius + 5 / viewport.scale, 0, Math.PI * 2);
        context.strokeStyle = active ? "#ffffff" : "rgba(255,255,255,.65)";
        context.lineWidth = 2 / viewport.scale;
        context.stroke();
      }
      context.beginPath();
      context.arc(node.x, node.y, radius, 0, Math.PI * 2);
      context.fillStyle = colorFor(node.kind);
      context.shadowColor = `${colorFor(node.kind)}66`;
      context.shadowBlur = active ? 20 : 8;
      context.fill();
      context.shadowBlur = 0;
      context.strokeStyle = "rgba(15,23,42,.7)";
      context.lineWidth = 2 / viewport.scale;
      context.stroke();
      context.fillStyle = "#0f172a";
      context.font = `700 ${Math.max(9, 11 / viewport.scale)}px Inter, sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(node.kind === "function" ? "ƒ" : node.kind.slice(0, 1).toUpperCase(), node.x, node.y + 0.5);
      if (viewport.scale > 0.52 || active || hovered) {
        context.font = `${11 / viewport.scale}px Inter, sans-serif`;
        context.textBaseline = "top";
        context.fillStyle = "rgba(241,245,249,.96)";
        context.fillText(shortened(node.label), node.x, node.y + radius + 7 / viewport.scale);
      }
    }
    context.restore();
  }

  function fit() {
    const values = [...positionsRef.current.values()];
    const { width, height } = sizeRef.current;
    if (!values.length) return;
    const minX = Math.min(...values.map((node) => node.x));
    const maxX = Math.max(...values.map((node) => node.x));
    const minY = Math.min(...values.map((node) => node.y));
    const maxY = Math.max(...values.map((node) => node.y));
    const graphWidth = Math.max(180, maxX - minX + 140);
    const graphHeight = Math.max(180, maxY - minY + 140);
    const scale = Math.max(0.18, Math.min(1.5, Math.min(width / graphWidth, height / graphHeight)));
    viewportRef.current = {
      scale,
      x: width / 2 - ((minX + maxX) / 2) * scale,
      y: height / 2 - ((minY + maxY) / 2) * scale,
    };
    draw();
  }

  function zoom(factor: number) {
    const { width, height } = sizeRef.current;
    const viewport = viewportRef.current;
    const next = Math.max(0.15, Math.min(3, viewport.scale * factor));
    const worldX = (width / 2 - viewport.x) / viewport.scale;
    const worldY = (height / 2 - viewport.y) / viewport.scale;
    viewportRef.current = { scale: next, x: width / 2 - worldX * next, y: height / 2 - worldY * next };
    draw();
  }

  useImperativeHandle(ref, () => ({
    fit,
    zoomIn: () => zoom(1.25),
    zoomOut: () => zoom(0.8),
    centerSelected: () => {
      const node = selectedRef.current ? positionsRef.current.get(selectedRef.current) : null;
      if (!node) return fit();
      const { width, height } = sizeRef.current;
      const scale = Math.max(0.8, viewportRef.current.scale);
      viewportRef.current = { scale, x: width / 2 - node.x * scale, y: height / 2 - node.y * scale };
      draw();
    },
  }));

  useEffect(() => {
    const previous = positionsRef.current;
    const next = new Map<string, PositionedNode>();
    const groups = [...new Set(data.nodes.map((node) => node.kind))];
    for (const node of data.nodes) {
      const existing = previous.get(node.key);
      if (existing) {
        next.set(node.key, { ...existing, ...node });
        continue;
      }
      const groupIndex = Math.max(0, groups.indexOf(node.kind));
      const groupAngle = (groupIndex / Math.max(1, groups.length)) * Math.PI * 2;
      const jitter = ((hash(node.key) % 1000) / 1000 - 0.5) * 1.2;
      const radius = 90 + (hash(`${node.key}:radius`) % 260);
      next.set(node.key, {
        ...node,
        x: Math.cos(groupAngle + jitter) * radius,
        y: Math.sin(groupAngle + jitter) * radius,
        vx: 0,
        vy: 0,
      });
    }
    positionsRef.current = next;
    let iteration = 0;
    const links = data.edges.map((edge) => ({ from: next.get(edge.fromKey), to: next.get(edge.toKey) })).filter((link) => link.from && link.to);
    const simulate = () => {
      const nodes = [...next.values()];
      for (let left = 0; left < nodes.length; left += 1) {
        for (let right = left + 1; right < nodes.length; right += 1) {
          const a = nodes[left];
          const b = nodes[right];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          const distanceSquared = Math.max(100, dx * dx + dy * dy);
          const distance = Math.sqrt(distanceSquared);
          dx /= distance;
          dy /= distance;
          const force = Math.min(2.4, 2_800 / distanceSquared);
          a.vx -= dx * force;
          a.vy -= dy * force;
          b.vx += dx * force;
          b.vy += dy * force;
        }
      }
      for (const link of links) {
        const from = link.from!;
        const to = link.to!;
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const force = (distance - 115) * 0.0045;
        from.vx += (dx / distance) * force;
        from.vy += (dy / distance) * force;
        to.vx -= (dx / distance) * force;
        to.vy -= (dy / distance) * force;
      }
      for (const node of nodes) {
        node.vx += -node.x * 0.0008;
        node.vy += -node.y * 0.0008;
        node.vx *= 0.86;
        node.vy *= 0.86;
        node.x += node.vx;
        node.y += node.vy;
      }
      draw();
      iteration += 1;
      if (iteration < 160) frameRef.current = requestAnimationFrame(simulate);
      else fit();
    };
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(simulate);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [data]);

  useEffect(() => {
    draw();
  }, [selectedKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = new ResizeObserver(([entry]) => {
      sizeRef.current = { width: entry.contentRect.width, height: entry.contentRect.height };
      if (viewportRef.current.x === 0 && viewportRef.current.y === 0) {
        viewportRef.current.x = entry.contentRect.width / 2;
        viewportRef.current.y = entry.contentRect.height / 2;
      }
      draw();
    });
    resize.observe(canvas);
    let pointer: { id: number; mode: "node" | "pan"; key?: string; x: number; y: number } | null = null;
    const worldPoint = (event: PointerEvent | WheelEvent | MouseEvent) => {
      const bounds = canvas.getBoundingClientRect();
      const screenX = event.clientX - bounds.left;
      const screenY = event.clientY - bounds.top;
      const viewport = viewportRef.current;
      return { screenX, screenY, x: (screenX - viewport.x) / viewport.scale, y: (screenY - viewport.y) / viewport.scale };
    };
    const hitNode = (x: number, y: number) => [...positionsRef.current.values()].reverse().find((node) => Math.hypot(node.x - x, node.y - y) <= 28);
    const onPointerDown = (event: PointerEvent) => {
      const point = worldPoint(event);
      const node = hitNode(point.x, point.y);
      pointer = { id: event.pointerId, mode: node ? "node" : "pan", key: node?.key, x: point.screenX, y: point.screenY };
      canvas.setPointerCapture(event.pointerId);
      if (node) onSelect(node.key);
      else onSelect(null);
    };
    const onPointerMove = (event: PointerEvent) => {
      const point = worldPoint(event);
      if (pointer) {
        if (pointer.mode === "node" && pointer.key) {
          const node = positionsRef.current.get(pointer.key);
          if (node) {
            node.x = point.x;
            node.y = point.y;
            node.vx = 0;
            node.vy = 0;
          }
        } else {
          viewportRef.current.x += point.screenX - pointer.x;
          viewportRef.current.y += point.screenY - pointer.y;
        }
        pointer.x = point.screenX;
        pointer.y = point.screenY;
        draw();
        return;
      }
      const node = hitNode(point.x, point.y);
      const key = node?.key ?? null;
      if (hoveredRef.current !== key) {
        hoveredRef.current = key;
        canvas.style.cursor = key ? "pointer" : "grab";
        draw();
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      pointer = null;
    };
    const onDoubleClick = (event: MouseEvent) => {
      const point = worldPoint(event);
      const node = hitNode(point.x, point.y);
      if (node) onExpand(node.key);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = worldPoint(event);
      const viewport = viewportRef.current;
      const nextScale = Math.max(0.15, Math.min(3, viewport.scale * (event.deltaY > 0 ? 0.9 : 1.1)));
      viewportRef.current = {
        scale: nextScale,
        x: point.screenX - point.x * nextScale,
        y: point.screenY - point.y * nextScale,
      };
      draw();
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("dblclick", onDoubleClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      resize.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [data, onExpand, onSelect]);

  return <canvas ref={canvasRef} className="size-full touch-none" aria-label="Interactive protocol knowledge graph" />;
});

function PropertyList({ value }: { value: Record<string, unknown> | undefined }) {
  if (!value || Object.keys(value).length === 0) return null;
  return (
    <div className="space-y-2">
      {Object.entries(value).slice(0, 12).map(([key, property]) => (
        <div key={key} className="grid grid-cols-[6.5rem_1fr] gap-2 text-[11px] leading-4">
          <span className="truncate text-slate-500">{key}</span>
          <span className="break-all text-slate-300">{typeof property === "string" ? property : JSON.stringify(property)}</span>
        </div>
      ))}
    </div>
  );
}

export function KnowledgeGraphExplorer({ daoId, conversationId, onConversationCreated, request }: GraphExplorerProps) {
  const workspace = useQuery(api.daoRuns.getDao, { daoId });
  const [revisionRunId, setRevisionRunId] = useState<Id<"daoRuns"> | null>(null);
  const summary = useQuery(api.knowledgeGraph.getSummaryForDao, { daoId, runId: revisionRunId ?? undefined });
  const [draftQuery, setDraftQuery] = useState("");
  const [executedQuery, setExecutedQuery] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [focusKeys, setFocusKeys] = useState<string[]>([]);
  const result = useQuery(api.knowledgeGraph.exploreDao, {
    daoId,
    runId: revisionRunId ?? undefined,
    query: executedQuery || undefined,
    kind: kind ?? undefined,
    nodeKeys: focusKeys.length ? focusKeys : undefined,
    maxNodes: 80,
    maxEdges: 180,
  });
  const [agentData, setAgentData] = useState<GraphData | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<GraphCanvasHandle>(null);
  const data = useMemo(
    () => agentData ?? (result ? { nodes: result.nodes as GraphNode[], edges: result.edges as GraphEdge[] } : null),
    [agentData, result],
  );
  const selected = data?.nodes.find((node) => node.key === selectedKey) ?? null;
  const connectedEdges = selected ? data?.edges.filter((edge) => edge.fromKey === selected.key || edge.toKey === selected.key) ?? [] : [];

  useEffect(() => {
    setAgentData(null);
    setSelectedKey(null);
    setAnswer(null);
    setFocusKeys([]);
    setExecutedQuery("");
    setDraftQuery("");
    setKind(null);
    setRevisionRunId(null);
  }, [daoId]);

  function selectRevision(value: string) {
    setRevisionRunId((value || null) as Id<"daoRuns"> | null);
    setAgentData(null);
    setSelectedKey(null);
    setAnswer(null);
    setFocusKeys([]);
    setExecutedQuery("");
    setDraftQuery("");
    setKind(null);
  }

  function executeSearch(event: FormEvent) {
    event.preventDefault();
    setAgentData(null);
    setFocusKeys([]);
    setExecutedQuery(draftQuery.trim());
    setSelectedKey(null);
  }

  function expandNode(key: string) {
    setAgentData(null);
    setExecutedQuery("");
    setDraftQuery("");
    setFocusKeys([key]);
    setSelectedKey(key);
  }

  async function askAgent(prompt = question) {
    const clean = prompt.trim();
    if (!clean || isAsking) return;
    setIsAsking(true);
    setError(null);
    setQuestion(clean);
    try {
      const response = await request<AgentGraphAnswer>("/graph/ask", {
        method: "POST",
        body: JSON.stringify({
          daoId,
          runId: revisionRunId,
          conversationId,
          question: clean,
          selectedNodeKey: selectedKey,
          visibleNodeKeys: data?.nodes.map((node) => node.key) ?? [],
        }),
      });
      onConversationCreated(response.conversationId);
      setAnswer(response.answerMarkdown);
      if (response.graph.nodes.length) {
        setAgentData(response.graph);
        setSelectedKey(response.graph.nodes[0].key);
        setExecutedQuery(response.suggestedQuery ?? "");
        setDraftQuery(response.suggestedQuery ?? "");
        window.setTimeout(() => canvasRef.current?.fit(), 80);
      }
    } catch (askError) {
      setError(askError instanceof Error ? askError.message : "Could not ask Codex about this graph");
    } finally {
      setIsAsking(false);
    }
  }

  if (summary === undefined || result === undefined) {
    return <div className="grid h-full place-items-center bg-slate-950 text-slate-400"><LoaderCircle className="size-5 animate-spin" /></div>;
  }
  if (summary === null || result === null || !data) {
    return (
      <div className="grid h-full place-items-center bg-slate-950 px-8 text-center text-slate-400">
        <div>
          <Network className="mx-auto size-10" />
          <p className="mt-4 text-sm">The knowledge graph is not available for {revisionRunId ? "this revision" : "this DAO"} yet.</p>
          {revisionRunId ? <Button type="button" className="mt-4" onClick={() => selectRevision("")}>Return to current graph</Button> : null}
        </div>
      </div>
    );
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-950 text-slate-100">
      <div className="flex min-h-14 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-950/95 px-4">
        <form onSubmit={executeSearch} className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-900 focus-within:border-violet-400">
          <span className="border-r border-slate-700 px-3 py-2 font-mono text-xs text-violet-300">MATCH</span>
          <Search className="ml-3 size-4 shrink-0 text-slate-500" />
          <input
            value={draftQuery}
            onChange={(event) => setDraftQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-slate-100 outline-none placeholder:text-slate-600"
            placeholder="Search contracts, mechanisms, risks, or relationships…"
            aria-label="Search knowledge graph"
          />
          <Button type="submit" className="m-1 h-8 bg-violet-500 px-3 text-white hover:bg-violet-400">Run</Button>
        </form>
        <select
          value={revisionRunId ?? ""}
          onChange={(event) => selectRevision(event.target.value)}
          className="h-9 max-w-44 rounded-lg border border-slate-700 bg-slate-900 px-2 text-xs text-slate-300 outline-none focus:border-violet-400"
          aria-label="Knowledge graph revision"
        >
          <option value="">Current DAO graph</option>
          {(workspace?.runs ?? []).map((run) => <option key={run._id} value={run._id}>Revision {run.revision ?? 1}</option>)}
        </select>
        <div className="hidden whitespace-nowrap text-xs text-slate-500 xl:block">
          {data.nodes.length} nodes · {data.edges.length} relationships
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-52 shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-950 p-3 xl:block">
          <div className="flex items-center justify-between px-2">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Node labels</p>
            <button type="button" onClick={() => setKind(null)} className="text-[10px] text-violet-300 hover:text-violet-200">All</button>
          </div>
          <div className="mt-2 space-y-1">
            {Object.entries(summary.kindCounts).sort((left, right) => right[1] - left[1]).map(([nodeKind, count]) => (
              <button
                key={nodeKind}
                type="button"
                onClick={() => { setKind(kind === nodeKind ? null : nodeKind); setAgentData(null); setFocusKeys([]); }}
                className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-400 hover:bg-slate-900", kind === nodeKind && "bg-slate-900 text-white")}
              >
                <span className="size-2.5 rounded-full" style={{ backgroundColor: colorFor(nodeKind) }} />
                <span className="min-w-0 flex-1 truncate">{nodeKind.replaceAll("_", " ")}</span>
                <span className="text-slate-600">{count}</span>
              </button>
            ))}
          </div>
          <div className="mt-6 border-t border-slate-800 pt-4">
            <p className="px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Graph database</p>
            <div className="mt-3 px-2 text-xs leading-5 text-slate-500">
              <p>{summary.snapshot.nodeCount.toLocaleString()} total nodes</p>
              <p>{summary.snapshot.edgeCount.toLocaleString()} total relationships</p>
              <p>{(summary.uncertaintyCount ?? 0).toLocaleString()} open uncertainties</p>
              <p className="mt-2 text-[10px]">Double-click a node to expand its neighborhood.</p>
            </div>
          </div>
        </aside>

        <div className="relative min-w-0 flex-1 overflow-hidden bg-[radial-gradient(circle_at_center,_rgba(76,29,149,.15),_transparent_42%)]">
          <GraphCanvas ref={canvasRef} data={data} selectedKey={selectedKey} onSelect={setSelectedKey} onExpand={expandNode} />
          <div className="absolute left-3 top-3 flex overflow-hidden rounded-lg border border-slate-700 bg-slate-900/90 shadow-xl backdrop-blur">
            <button type="button" onClick={() => canvasRef.current?.zoomIn()} className="border-r border-slate-700 p-2 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Zoom in"><ZoomIn className="size-4" /></button>
            <button type="button" onClick={() => canvasRef.current?.zoomOut()} className="border-r border-slate-700 p-2 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Zoom out"><ZoomOut className="size-4" /></button>
            <button type="button" onClick={() => canvasRef.current?.fit()} className="border-r border-slate-700 p-2 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Fit graph"><Maximize2 className="size-4" /></button>
            <button type="button" onClick={() => canvasRef.current?.centerSelected()} className="p-2 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Center selected node"><Focus className="size-4" /></button>
          </div>
          {agentData ? (
            <button type="button" onClick={() => { setAgentData(null); setFocusKeys([]); setExecutedQuery(""); setDraftQuery(""); }} className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/15 px-3 py-2 text-xs text-violet-200 backdrop-blur hover:bg-violet-500/25">
              <Sparkles className="size-3.5" /> Agent-selected subgraph · Show overview
            </button>
          ) : null}
        </div>

        <aside className="flex w-[22rem] shrink-0 flex-col border-l border-slate-800 bg-slate-950 max-lg:w-80 max-md:hidden">
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {selected ? (
              <div>
                <div className="flex items-start gap-3">
                  <span className="mt-1 size-3 shrink-0 rounded-full" style={{ backgroundColor: colorFor(selected.kind) }} />
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-white">{selected.label}</p>
                    <p className="mt-1 text-[10px] uppercase tracking-[0.12em] text-slate-500">{selected.kind.replaceAll("_", " ")} · {selected.origin}</p>
                  </div>
                </div>
                {selected.summary ? <p className="mt-4 text-xs leading-5 text-slate-400">{selected.summary}</p> : null}
                <div className="mt-4 flex items-center gap-2 text-[11px] text-slate-500">
                  <CircleDot className="size-3.5" /> {Math.round(selected.confidence * 100)}% confidence
                  <span>·</span> {connectedEdges.length} visible links
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => expandNode(selected.key)} className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:border-slate-600 hover:text-white">Expand neighbors</button>
                  <button type="button" onClick={() => void askAgent(`Explain ${selected.label} and show the most important relationships around it.`)} disabled={isAsking} className="rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 py-2 text-xs text-violet-200 hover:bg-violet-500/20 disabled:opacity-50">Explain with Codex</button>
                </div>
                <details className="mt-5 border-t border-slate-800 pt-4" open>
                  <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Properties</summary>
                  <div className="mt-3"><PropertyList value={selected.properties} /></div>
                </details>
                <details className="mt-5 border-t border-slate-800 pt-4">
                  <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Evidence · {selected.evidence.length}</summary>
                  <div className="mt-3 space-y-3">
                    {selected.evidence.slice(0, 8).map((item, index) => (
                      <div key={index} className="rounded-lg bg-slate-900 p-3 text-[10px] leading-4 text-slate-400">
                        <p className="font-medium text-slate-300">{String(item.kind ?? "evidence")}</p>
                        <p className="mt-1 break-all">{String(item.ref ?? "")}</p>
                        <p className="mt-1 text-slate-500">{String(item.basis ?? "")}</p>
                      </div>
                    ))}
                  </div>
                </details>
                <p className="mt-5 break-all border-t border-slate-800 pt-4 font-mono text-[9px] leading-4 text-slate-600">{selected.key}</p>
              </div>
            ) : (
              <div className="grid min-h-48 place-items-center text-center">
                <div><Braces className="mx-auto size-6 text-slate-600" /><p className="mt-3 text-xs leading-5 text-slate-500">Select a node to inspect its properties, provenance, and relationships.</p></div>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-slate-800 bg-slate-950 p-3">
            <div className="mb-2 flex items-center gap-2 px-1">
              <Bot className="size-4 text-violet-300" />
              <p className="text-xs font-medium text-slate-200">Ask Codex about this graph</p>
            </div>
            {answer ? (
              <div className="mb-3 max-h-48 overflow-y-auto rounded-lg border border-violet-400/20 bg-violet-500/5 p-3 text-xs leading-5 text-slate-300">
                <AssistantMessageContent body={answer} />
              </div>
            ) : null}
            <form onSubmit={(event) => { event.preventDefault(); void askAgent(); }} className="rounded-xl border border-slate-700 bg-slate-900 p-2 focus-within:border-violet-400">
              <Textarea
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder={selected ? `Ask about ${shortened(selected.label, 34)}…` : "Which contracts control liquidation?"}
                className="min-h-16 resize-none border-0 bg-transparent text-xs text-slate-100 shadow-none placeholder:text-slate-600 focus-visible:ring-0"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <div className="flex items-center justify-between px-1 pb-1">
                <span className="text-[9px] text-slate-600">Returns an evidence-backed subgraph</span>
                <Button type="submit" size="icon" className="size-7 bg-violet-500 hover:bg-violet-400" disabled={!question.trim() || isAsking} aria-label="Ask Codex">
                  {isAsking ? <LoaderCircle className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                </Button>
              </div>
            </form>
            {error ? <p className="mt-2 px-1 text-[10px] leading-4 text-rose-400">{error}</p> : null}
          </div>
        </aside>
      </div>
    </section>
  );
}
