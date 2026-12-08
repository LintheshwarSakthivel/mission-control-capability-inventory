# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Mission 2's AI Capability Catalogue: it stores and serves capability manifests (Skills, MCP Servers, AI Agents) as defined by Mission 4's *AI Capability Standards v0.1*. That standard is checked in at the repo root (`Mission4-Capability-Standards-v0.1-for-Mission2 (1) 1.md`) and is the source of truth for behaviour. Comments throughout the code cite its section numbers (e.g. `4.2`, `5.3`); read the cited section before changing a rule. Items marked `[Proposal]` (categories, `maturity`, `x-classification`) are not yet agreed between the missions.

Three parts, no root `package.json` — run npm commands inside each package:

| Part | Folder | Stack | Address |
|---|---|---|---|
| Database | `db/`, `docker-compose.yml` | PostgreSQL 16 (Docker, container `mission2-catalog-db`) | `127.0.0.1:5432` |
| API | `catalog-api/` | Node 22+, Express 5, Prisma 7, run with `tsx` (no build step) | `127.0.0.1:3000` |
| UI | `catalog-ui/` | React 19, Vite 8, Tailwind 4 | `127.0.0.1:5173` |

## Commands

Whole stack:

```sh
./run.sh                                   # DB + seed + API + UI; creates .env files, installs deps, generates Prisma client on first use
./run.sh --no-seed
./run.sh stop                              # stops the DB container
docker compose up -d                       # database only
docker compose --profile app up --build    # everything in Docker: seed, API, UI and the embedding server (the embedding fill is never run by Compose; use `npm run embed`)
docker compose --profile embedding up -d --build embedding-server   # embedding server only
docker compose down -v                     # wipe the database volume
```

`catalog-api/`:

```sh
npm run dev                # tsx watch
npm run serve              # runs `prisma generate` first (the `preserve` hook)
npm start                  # production entry point (Render): runs `serve`
npm run seed               # load examples/ (the standard's 3 examples)
npm run seed:market-data   # load market-data/
npx tsx src/seed.ts market-data --check    # validate a folder of manifests without storing
npm run embed              # fill capability_embedding; needs the embedding server running
npm run embed -- --check   # show the text that would be embedded; nothing embedded or stored
npm run embed -- --force   # embed everything again
npm run typecheck
npm test                   # all tests
npx tsx --test test/validator.test.ts                              # validator only — no database needed
npx tsx --test --test-name-pattern "lifecycle" test/validator.test.ts   # single test by name
npm run generate           # prisma generate -> generated/ (gitignored)
npm run db:pull            # re-introspect prisma/schema.prisma from the live database
```

`test/api.test.ts` needs the database running **and** `npm run seed` done; it writes under the `api-test/` namespace and deletes those rows afterwards. `test/validator.test.ts` uses an in-memory fake `Catalogue` and has no database dependency.

`catalog-ui/`:

```sh
npm run dev
npm run build              # tsc --noEmit && vite build
npm run typecheck
```

There are no UI tests and no linter in either package; `typecheck` is the only static check.

## Architecture

### Database schema is hand-written SQL, not Prisma migrations

`db/001_schema.sql` is the source of truth. Postgres runs it **only on first start with an empty volume**. `catalog-api/prisma/schema.prisma` is introspected from it (`prisma db pull`) — do not use `prisma migrate`. To change the schema: edit the SQL, apply it (via `psql` or `docker compose down -v` + restart, which deletes data), then `npm run db:pull && npm run generate`.

Everything lives in the `catalog` Postgres schema (set both in `DATABASE_URL`'s `?schema=catalog` and the `PrismaPg` adapter in `src/db.ts`). The Prisma client is generated into `catalog-api/generated/` and imported as `../generated/client.js`.

The SQL constraints are a backstop only; the API validator is where the standard's rules are enforced and reported.

`db/002_embedding.sql` adds `capability_embedding`: one pgvector embedding per capability, for meaning-based search (not part of the standard). It needs the `vector` extension, which is why the database image is `pgvector/pgvector:pg16-trixie` rather than `postgres:16`. The column is `vector(1024)` because the chosen model is `microsoft/harrier-oss-v1-0.6b`; a different model means recreating the column and re-embedding. Prisma sees the column as `Unsupported("vector")`, so reads and writes of it need raw SQL. The SQL file lists the fields that make up the embedded text.

The embedding server (`embedding-server/`, Python) owns the whole conversion: `capability_text.py` builds a capability's text and hash, and `POST /v1/capability-embeddings` in `app.py` embeds the ones whose hash changed. `catalog-api/src/embed.ts` only sends manifests and stores the returned rows through `saveEmbedding()` in `repository.ts` — keep text-building logic out of the Node side. Embedding is not triggered by `POST`/`PUT` yet. The table is queried only by `POST /capabilities/search` (`searchByEmbedding()` in `repository.ts`), which takes a ready-made vector and returns `id` and `score` only; it embeds nothing itself. Its caller, the recommendation-engine MCP server, gets that vector from the same `POST /v1/capability-embeddings`, so a query is embedded exactly like a stored capability, with no query prefix. The search leaves out retired capabilities with `IS DISTINCT FROM 'retired'`, because most records have no lifecycle status. The search tests store made-up vectors under a model name of their own, so they do not need `npm run embed`. The server's tests (`python -m unittest` in `embedding-server/`) need no model.

`npm run db:pull` introspects whatever `DATABASE_URL` in `catalog-api/.env` points at. If that is not the local database, override `DATABASE_URL` for the command.

### Validation pipeline (`catalog-api/src/manifest/`)

Every write path — `POST`, `PUT`, and the seed script — goes through the same four stages, orchestrated by `validate.ts`:

1. **readability** (`parse.ts`) — YAML/JSON parsed as YAML 1.2 with duplicate-key detection; also builds the JSON-Pointer → line/column map used to locate findings.
2. **structure** (`structure.ts`) — a declarative `Spec` tree for the manifest plus the fixed enum lists. These exported lists are reused by `app.ts` for query-filter validation and must stay in sync with the enums in `db/001_schema.sql`.
3. **consistency** (`consistency.ts`, and `update.ts` for `PUT`) — checks that need other records, done through the `Catalogue` interface. Skipped if earlier stages produced errors. `update.ts` holds the lifecycle transition table and the semver-bump rules (breaking/additive change detection).
4. **completeness** (`completeness.ts`) — the level a valid record reaches (`none → discoverable → assessable → adoptable → governed`) and what is missing for the next. Computed on read, never stored.

Findings have a severity of `error`, `warning`, or `unverified`; only `error` rejects a record. Validation modes: `create` (duplicate-id check applies), `update` (compares against the previous record), `check` (re-validates a stored record).

The `Catalogue` interface is the seam between validator and storage: `repository.ts` exports the real implementation (`catalogue`), tests supply a fake. New cross-record checks should add a method there rather than import Prisma into `manifest/`.

### Storage (`repository.ts`)

Manifests are not stored as blobs. `columns()`/`children()` flatten a manifest into the `capability` row plus ordered child tables (use cases, publications, interfaces, runtime, setup, dependencies); `toManifest()` rebuilds the manifest shape on read. Adding a manifest field therefore means touching: the SQL schema, the Prisma schema, the `Spec` in `structure.ts`, both mapping directions in `repository.ts`, and `openapi.yaml`.

Details that are easy to break:
- `setup_declared` / `dependencies_declared` distinguish "field absent" from "empty array" — the distinction affects completeness.
- `x-classification` goes into dedicated columns only when it has the proposed shape; otherwise it is kept with the other `x-*` fields in `extensions`.
- `search_vector` is a tsvector maintained by a DB trigger, which Prisma cannot query. Search (`q`) ranks matches with raw SQL, then applies filters through Prisma.

### HTTP layer (`app.ts`)

`createApp()` builds the Express app (`server.ts` only listens; tests call `createApp()` directly on port 0). The contract is `catalog-api/openapi.yaml` — keep it in step with route changes. Errors are thrown as `Problem` and rendered as RFC 9457 `application/problem+json`, carrying `findings` for validation failures (422; 409 when the only error is `DUPLICATE_ID`). Unknown query parameters are rejected with 400. Capability ids are `namespace/name`, so routes are `/capabilities/:namespace/:name`.

There is deliberately no `DELETE`: ids are never removed or reused (standard 4.2). Retire a capability through `lifecycleStatus`.

### UI (`catalog-ui/`)

The browser only calls `/api/...`; Vite's dev and preview servers proxy that to the API and strip the `/api` prefix (`vite.config.ts`, target overridable with `API_PROXY_TARGET`). The Docker image serves the UI with `vite preview`, so the proxy is also what runs in the container.

`src/frontend/api/capabilitiesApi.ts` is the only place that talks to the API; it merges each record's `completeness` into the manifest to form the UI's `Capability` type (`src/models/capability.model.ts`), which types only the fields the UI reads. Navigation is page state in `App.tsx` (no router); saved items live in `localStorage`.

Not wired to real data yet: Radar scores are mock, notifications are hard-coded, the Models tab is empty, Contribute is a placeholder. The verification badge is intentionally hidden — `verificationStatus` is not in the standard and the decision is on hold.

## Environment

- Root `.env` holds the Postgres credentials for Compose; `catalog-api/.env` holds `DATABASE_URL`. Both are gitignored and created by `run.sh`.
- Embedding settings: root `.env` has `EMBEDDING_MODEL` and `EMBEDDING_PORT` (Compose passes the model to the `embedding-server` service, profile `embedding`); `embedding-server/.env` has `MODEL_ID`, `HOST`, `PORT` for a direct `python app.py` run; `catalog-api/.env` has `EMBEDDING_URL` and `EMBEDDING_MODEL`. The model name must match in all three. Each folder has a committed `.env.example`.
- The API is deployed on Render, which starts it with `npm start`. `generated/` is gitignored, so the server relies on the `preserve` hook to run `prisma generate` at startup — keep that hook, and keep `prisma` in `dependencies` (not `devDependencies`) so the CLI is installed there.
- `logs/` and `backups/` are gitignored working directories (`run.sh` writes `logs/api.log`, `ui.log`, `seed.log`).
- The API logs one JSON line to standard output per `POST /capabilities/search` (`event: search`) and per `GET /capabilities/{namespace}/{name}` (`event: read`), with the caller's `X-Run-Id` as `runId`: the two calls an MCP tool run makes. It lands in `logs/api.log` under `run.sh` and in `docker logs` under Compose.
- The embedding flow logs JSON lines to `logs/embed.log` (`npm run embed`: `run_start`, `post`, `capability`, `insert`, `run_end`) and `logs/embedding-server.log` (the Python server: `startup`, `request`, `capability`, `request_end`, `embeddings`). One `runId` per run links the two files (sent as the `X-Run-Id` header). Log the embedded text and hash, never the vector. `LOG_DIR` overrides the folder in either service.
- The README's `cd` path is from another machine; ignore it.
- `DeprecationWarning: Calling client.query() …` in the API log comes from the Prisma 7.10.1 Postgres adapter and is harmless.
- `.claude/skills/` contains pinned Prisma skills (`skills-lock.json`); use them for Prisma CLI/client questions.
