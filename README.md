# Qwatch

A Docker-first React chat app using shadcn/ui conventions, a self-hosted Convex backend, Postgres, and a dedicated Codex Agent API. The local Agent API authenticates with your ChatGPT account through Codex's device authorization flow and keeps credentials outside the browser.

## Start

You only need Docker Desktop (or Docker Engine with Compose):

```bash
docker compose up --build
```

Open:

- App: http://localhost:5475
- Convex dashboard: http://localhost:6791
- Convex API: http://localhost:33210
- Agent API: http://localhost:4500
- Postgres: `localhost:5433` (`convex` / `convex-local-only`)

The first start downloads/builds the images and dependencies. After that, edits under `src/` hot-reload Vite and edits under `convex/` are pushed automatically by `convex dev`.

On first visit the frontend only shows ChatGPT authentication. Select **Continue with ChatGPT**, copy the one-time code, and complete the sign-in in the page that opens. Codex credentials are stored in the private `codex-home` Docker volume; they are never returned to React or saved in Convex.

This is intentionally a local, single-user development architecture. Do not expose the Agent API port publicly without adding application-level sessions, CSRF protection, per-user credential isolation, and TLS.

The dashboard asks for an admin key. Print the automatically generated local key with:

```bash
docker compose run --rm --no-deps --entrypoint cat convex-init /convex-config/admin-key
```

## Stop and reset

Stop while keeping local data:

```bash
docker compose down
```

Delete all local Postgres, Convex, dependency, and generated-key volumes:

```bash
docker compose down --volumes
```

The credentials and fixed instance secret in `compose.yaml` are development-only. Replace them before using this stack outside a local machine.
