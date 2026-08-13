import { BookOpenText, Radar } from "lucide-react";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="flex items-center gap-2 font-semibold">
          <span className="grid size-7 place-items-center rounded-lg bg-fd-primary text-fd-primary-foreground">
            <Radar className="size-4" />
          </span>
          Qwatch
          <span className="hidden text-xs font-normal text-fd-muted-foreground sm:inline">Agent handbook</span>
        </span>
      ),
    },
    links: [
      { text: "Start here", url: "/docs", icon: <BookOpenText /> },
    ],
  };
}
