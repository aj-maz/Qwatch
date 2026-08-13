import { renderMermaidSVG } from "beautiful-mermaid";

type Props = {
  chart: string;
  caption: string;
};

export function ArchitectureDiagram({ chart, caption }: Props) {
  try {
    const svg = renderMermaidSVG(chart, {
      bg: "var(--color-fd-card)",
      fg: "var(--color-fd-foreground)",
      line: "var(--color-fd-muted-foreground)",
      accent: "#49c78e",
      muted: "var(--color-fd-muted)",
      interactive: false,
      transparent: true,
    }).replace(/<script[\s\S]*?<\/script>/gi, "");
    return (
      <figure className="architecture-diagram" aria-label={caption}>
        <div dangerouslySetInnerHTML={{ __html: svg }} />
        <figcaption>{caption}</figcaption>
      </figure>
    );
  } catch {
    return (
      <figure className="architecture-diagram" aria-label={caption}>
        <pre>{chart}</pre>
        <figcaption>{caption} (diagram source fallback)</figcaption>
      </figure>
    );
  }
}
