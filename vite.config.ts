import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5475,
    watch: {
      usePolling: true,
    },
    proxy: {
      "/agent-api": {
        target: "http://world-router:4400",
        changeOrigin: true,
        rewrite: (requestPath) => requestPath.replace(/^\/agent-api/, ""),
      },
    },
  },
});
