# Qwatch

A Docker-first React chat starter using shadcn/ui conventions, a self-hosted Convex backend, and Postgres. There is intentionally no AI integration yet: every message receives a deterministic silly reply.

## Start

You only need Docker Desktop (or Docker Engine with Compose):

```bash
docker compose up --build
```

Open:

- App: http://localhost:5475
- Convex dashboard: http://localhost:6791
- Convex API: http://localhost:33210
- Postgres: `localhost:5433` (`convex` / `convex-local-only`)

The first start downloads/builds the images and dependencies. After that, edits under `src/` hot-reload Vite and edits under `convex/` are pushed automatically by `convex dev`.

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
