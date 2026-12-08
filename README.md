# Mission 2 · AI Capability Catalogue

Stores and serves AI capability manifests (Skills, MCP Servers, AI Agents) as defined by
Mission 4's *AI Capability Standards v0.1* (`Mission4-Capability-Standards-v0.1-for-Mission2 (1) 1.md`).

| Part | Folder | Runs on |
|---|---|---|
| Database | `db/`, `docker-compose.yml` | PostgreSQL 16 in Docker, `127.0.0.1:5432` |
| Backend API | `catalog-api/` | Node.js + Express 5 + Prisma 7, `http://127.0.0.1:3000` |
| Frontend | `catalog-ui/` | React 19 + Vite 8, `http://127.0.0.1:5173` |

Start them in this order: **database → backend → frontend**.

## Full Docker setup (DB + API + UI + seed + embeddings)

This starts the full stack and runs both seed commands before the API starts. It also starts the
embedding server, but embeds nothing: the embedding fill is only run by hand with `npm run embed`
(see "Load data").

```sh
docker compose --profile app up --build
```

Services:
- Postgres on `127.0.0.1:5432`
- API on `http://127.0.0.1:3000`
- UI on `http://127.0.0.1:5173`
- Embedding server on `http://127.0.0.1:8000`

The first start downloads about 1.2 GB of model weights, and the model runs on the CPU inside Docker,
so the embedding server can take several minutes to become healthy. Give Docker at least 6 GB of
memory. The API and UI do not wait for it.

Stop everything:

```sh
docker compose --profile app down
```

Reset all database data:

```sh
docker compose --profile app down -v
```

## Quick start: one command

```sh
./run.sh            # starts the database, loads the data, starts the API and the UI
./run.sh --no-seed  # same, without loading the example and market data
./run.sh stop       # stops the database container
```

`run.sh` checks Docker, Node.js 22+ and that ports 3000 and 5173 are free. On first use it creates
the `.env` files, installs dependencies and generates the Prisma client. Records that already exist
are skipped when loading data. Press **Ctrl+C** to stop the API and UI; the database keeps running.
Logs go to `logs/` (`api.log`, `ui.log`, `seed.log`).

The embedding flow writes two more files there, one JSON object per line:

| File | Written by | Events |
|---|---|---|
| `logs/embed.log` | `npm run embed` | `run_start`, `post` (each request to the embedding server), `capability` (id, hash and the embedded text), `insert` (each database insert), `run_end` |
| `logs/embedding-server.log` | the embedding server | `startup`, `request`, `capability` (id, hash, text and `embedded` / `unchanged` / `dry_run` / `failed`), `request_end`, `embeddings` |

Each run of `npm run embed` has a `runId` that appears in both files, so one run can be followed across
the two services: `grep <runId> logs/embed.log logs/embedding-server.log`. Vectors are never logged.
The files grow by append; delete them when they are no longer needed. `LOG_DIR` in either service's
`.env` moves its file elsewhere.

The sections below do the same steps by hand.

## Prerequisites

- Docker Desktop (with Docker Compose)
- Node.js 22 or later, with npm
- `openssl` (only to generate a password on first setup)

All commands below run from the project folder. Note the space at the end of its name:

```sh
cd "/Users/harieharaanduraikannu/Documents/Mission Control "
```

---

## 1. Database

### First setup

Create `.env` in the project folder. It holds the database password; never commit it.

```sh
printf 'POSTGRES_DB=capability_catalog\nPOSTGRES_USER=catalog_admin\nPOSTGRES_PASSWORD=%s\nPOSTGRES_PORT=5432\n' \
  "$(openssl rand -hex 16)" > .env
chmod 600 .env
```

### Start

```sh
docker compose up -d
docker compose ps          # wait until mission2-catalog-db shows "healthy"
```

On the **first start with an empty volume**, Postgres runs every file in `db/`:
`db/001_schema.sql` creates the `catalog` schema, tables, enums, indexes, the search trigger and the
[Proposal] categories; `db/002_embedding.sql` enables the pgvector extension and creates
`capability_embedding` (one 1024-length vector per capability, used by the meaning-based search
`POST /capabilities/search`; filled by `npm run embed`, see "Load data"). These scripts do **not** run again on later starts. The database image is
`pgvector/pgvector:pg16-trixie` because `002` needs the extension.

### Stop, reset, connect

```sh
docker compose stop        # stop, keep data
docker compose down        # remove the container, keep data
docker compose down -v     # remove the container AND all data (re-created from db/ on the next start)

docker exec -it mission2-catalog-db psql -U catalog_admin -d capability_catalog   # SQL shell
```

After `down -v`, start the database again and re-run the seeds (step 2).

---

## 2. Backend API (`catalog-api/`)

### First setup

```sh
cd catalog-api
npm install

# Connection string for the API, using the password from ../.env
PW=$(grep '^POSTGRES_PASSWORD=' ../.env | cut -d= -f2)
printf 'DATABASE_URL="postgresql://catalog_admin:%s@localhost:5432/capability_catalog?schema=catalog"\n' "$PW" > .env
chmod 600 .env

npx prisma generate        # builds the Prisma client into generated/ (re-run after schema changes)
```

### Load data

```sh
npm run seed               # the 3 examples from the standard (examples/)
npm run seed:market-data   # 15 real public capabilities (market-data/); each file lists its sources
```

Both use the same validation as `POST /capabilities`. Records that already exist are skipped.
To only validate a folder without storing anything: `npx tsx src/seed.ts market-data --check`.

To fill the embedding table for the stored capabilities (the embedding server must be running, see
`embedding-server/README.md`):

```sh
npm run embed              # fill capability_embedding
npm run embed -- --check   # show the text that would be embedded, without embedding or storing
npm run embed -- --force   # embed everything again
```

Capabilities whose text has not changed are skipped, so it is safe to re-run after seeding or updates.

### Run

```sh
npm run serve              # http://127.0.0.1:3000
npm run dev                # same, restarts on file changes
```

Check it:

```sh
curl localhost:3000/health
curl "localhost:3000/capabilities?capabilityType=mcp_server&limit=5"
curl "localhost:3000/capabilities?q=github"
curl localhost:3000/capabilities/microsoft/playwright-mcp
curl localhost:3000/capabilities/microsoft/playwright-mcp/validation
```

Add or replace a manifest (YAML or JSON):

```sh
curl -X POST localhost:3000/capabilities -H 'content-type: application/yaml' \
     --data-binary @path/to/my-tool.capability.yaml
curl -X PUT  localhost:3000/capabilities/ai-platform/sql-review -H 'content-type: application/yaml' \
     --data-binary @examples/sql-review.capability.yaml
```

The full contract is in `catalog-api/openapi.yaml` (it can be imported into Postman).

| Endpoint | Purpose |
|---|---|
| `GET /health` | API and database status |
| `GET /capabilities` | List. Filters: `capabilityType`, `category`, `interfaceType`, `runtimeKind`, `affiliation`, `lifecycleStatus`, `maturity`, `costModel`, `riskTier`, `sourceType`, `platform`. Search: `q`. Paging: `limit` (max 100), `offset` |
| `POST /capabilities` | Add a manifest. Any validation error → 422 (409 for a duplicate id) with the findings |
| `POST /capabilities/search` | Meaning-based search (not part of the standard). Body: `embedding` (1024 numbers), optional `model` and `limit` (1 to 100, default 5). Returns `{ "results": [{ "id", "score" }] }`, best first. See `embedding-logic.md` |
| `GET /capabilities/{namespace}/{name}` | One record with its completeness level |
| `PUT /capabilities/{namespace}/{name}` | Replace a record (the standard's update rules apply) |
| `GET /capabilities/{namespace}/{name}/validation` | Re-validate a stored record |
| `GET /categories` | [Proposal] functional categories |

There is no DELETE: ids are never removed or reused (standard 4.2).

### Settings

| Variable | Where | Default |
|---|---|---|
| `DATABASE_URL` | `catalog-api/.env` | none (required) |
| `HOST` | environment | `127.0.0.1` |
| `PORT` | environment | `3000` |
| `EMBEDDING_URL` | `catalog-api/.env` | `http://127.0.0.1:8000` |
| `EMBEDDING_MODEL` | `catalog-api/.env`, and the root `.env` for Docker | `microsoft/harrier-oss-v1-0.6b` |
| `EMBEDDING_PORT` | root `.env` (port Docker publishes the embedding server on) | `8000` |

Each folder has a `.env.example` listing its settings. `embedding-server/README.md` covers that
server's own settings.

### Tests

```sh
npm test                   # validator unit tests + API tests (needs the database and `npm run seed`)
npm run typecheck
```

The API tests write records under the `api-test/` namespace and remove them afterwards.

---

## 3. Frontend (`catalog-ui/`)

The CDW AI Capability Hub UI, wired to the backend above.

```sh
cd catalog-ui
npm install
npm run dev                # http://127.0.0.1:5173
```

The UI calls `/api/...`. The Vite dev server forwards those calls to the backend on
`http://127.0.0.1:3000` and removes the `/api` prefix (see `catalog-ui/vite.config.ts`),
so **the backend must be running**.

Production build:

```sh
npm run build              # type-checks and writes dist/
npm run preview            # serves dist/ on http://127.0.0.1:4173 with the same /api forwarding
```

Not connected to data yet: the Radar uses mock scores, notifications are hard-coded, the Models
tab is empty and Contribute is a placeholder. The verification badge is hidden: `verificationStatus`
is not in the standard, and that decision is on hold.

---

## Everyday start and stop

Use three terminals:

```sh
# terminal 1: database
docker compose up -d

# terminal 2: backend
cd catalog-api && npm run serve

# terminal 3: frontend
cd catalog-ui && npm run dev
```

Stop with Ctrl+C in terminals 2 and 3, then `docker compose stop`.

## Backups

```sh
mkdir -p backups
docker exec mission2-catalog-db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' \
  > "backups/capability_catalog-$(date +%Y%m%d-%H%M%S).sql"
```

Restore a dump (replaces everything in the `catalog` schema):

```sh
docker exec mission2-catalog-db psql -U catalog_admin -d capability_catalog -c 'DROP SCHEMA catalog CASCADE'
docker exec -i mission2-catalog-db psql -U catalog_admin -d capability_catalog < backups/<file>.sql
```

## Troubleshooting

| Problem | Fix |
|---|---|
| `Port 5432/3000/5173 is already in use` | Stop the other process (`lsof -nP -iTCP:<port> -sTCP:LISTEN`), or change `POSTGRES_PORT` / `PORT` |
| API: `DATABASE_URL is not set` | Create `catalog-api/.env` (step 2) |
| API: `Can't reach database server` | Run `docker compose ps` and start the database first |
| UI: "Unable to reach the capability catalogue API" | Start the backend on port 3000 |
| Changes to `db/001_schema.sql` have no effect | The init scripts only run on an empty volume. Apply the change with `psql`, or run `docker compose down -v` and start again (deletes data) |
| `DeprecationWarning: Calling client.query() …` in the API log | Comes from the Prisma 7.10.1 Postgres adapter; harmless |

## Project layout

```
db/001_schema.sql            database schema (runs on first start)
db/002_embedding.sql         pgvector extension and the embedding table (runs on first start)
docker-compose.yml, .env     database container and its password
catalog-api/
  src/manifest/              validator for the standard (stages, completeness, update rules)
  src/app.ts, repository.ts  HTTP routes and database access
  src/embed.ts               `npm run embed`: sends capabilities to the embedding server, stores the vectors
  examples/                  the 3 examples from the standard (1.4)
  market-data/               15 researched real capabilities
  openapi.yaml               API contract
  test/                      tests
catalog-ui/                  React UI
embedding-server/            Python model server; turns capabilities into text and vectors
backups/                     code and database backups
```
