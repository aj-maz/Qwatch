import type { Metadata } from "next";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ReactNode } from "react";
import "./global.css";

export const metadata: Metadata = {
  title: {
    default: "Qwatch Agent Handbook",
    template: "%s · Qwatch Agent Handbook",
  },
  description: "A human-first guide to Qwatch's agent architecture, evidence pipeline, capability system, and operations.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col bg-fd-background text-fd-foreground antialiased">
        <RootProvider
          search={{
            options: { api: "/api/search" },
          }}
        >
          {children}
        </RootProvider>
      </body>
    </html>
  );
}
