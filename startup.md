# Local setup: start, seed and embed

How to run the AI Capability Catalogue on your own machine with Docker, load the sample data, and
generate the embeddings. `README.md` has the full reference; this page is the short path.

## What you get

| Service | Address | What it is |
|---|---|---|
| UI | http://127.0.0.1:5173 | The catalogue in the browser |
| API | http://127.0.0.1:3000 | `catalog-api` (try `/health`, `/capabilities`) |
| Embedding server | http://127.0.0.1:8000 | Python server running the `microsoft/harrier-oss-v1-0.6b` model |
| Database | 127.0.0.1:5432 | PostgreSQL 16 with pgvector |

## Before you start

- **Docker Desktop** (or Rancher Desktop) with Docker Compose.
- **Docker memory set to at least 6 GB.** The embedding model loads inside Docker.
- **About 6 GB of free disk** for the images and the 1.2 GB model download.
- **Ports 3000, 5173, 8000 and 5432 free.**

Node.js and Python are not needed for this route; everything runs in containers.

## 1. Get the code and create the settings file

```sh
git clone https://github.com/LintheshwarSakthivel/mission-control-capability-inventory.git
cd mission-control-capability-inventory
cp .env.example .env
```

Open `.env` and set `POSTGRES_PASSWORD` to a password of your choice. Do this before the first start:
the database keeps the password it was first created with.

If port 5432 is already used on your machine, change `POSTGRES_PORT` in `.env` (for example to 5433).

## 2. Start everything

```sh
docker compose --profile app up --build -d
```

This does the following, in order:

1. Starts the database. On the first start it creates the schema, including the embedding table.
2. **Seeds the data**: 3 examples from the standard and 15 real capabilities, 18 in total.
3. Starts the API and the UI.
4. Starts the embedding server.

The first start takes several minutes: it builds the images and the embedding server downloads its
model. Later starts are fast because the model is kept in a Docker volume.

## 3. Check it is up

```sh
docker compose --profile app ps
```

| Service | Expected state |
|---|---|
| `postgres` | running (healthy) |
| `catalog-seed` | exited (0) — it runs once and stops |
| `catalog-api` | running |
| `catalog-ui` | running |
| `embedding-server` | running (healthy) — shows `health: starting` while the model loads |

Open http://127.0.0.1:5173 to see the catalogue.

The embedding server is ready when this returns `"status":"ok"`:

```sh
curl http://127.0.0.1:8000/health
```

`curl: (52) Empty reply from server` means the model is still downloading or loading. Wait and try
again; follow progress with `docker compose logs -f embedding-server`.

## 4. Seeding

Seeding happens automatically in step 2. To run it again, for example after adding manifest files:

```sh
docker compose --profile app exec catalog-api npm run seed               # examples/
docker compose --profile app exec catalog-api npm run seed:market-data   # market-data/
```

Capabilities that are already loaded are skipped, so re-running is safe.

## 5. Embedding

Embedding is **not** run at startup. Run it by hand once the embedding server is healthy.

Preview what will be embedded. This writes nothing:

```sh
docker compose --profile app exec -e EMBEDDING_URL=http://embedding-server:8000 catalog-api npm run embed -- --check
```

Generate and store the embeddings:

```sh
docker compose --profile app exec -e EMBEDDING_URL=http://embedding-server:8000 catalog-api npm run embed
```

It prints one line per capability and ends with a total such as `18 embedded, 0 unchanged, 0 failed`.
The model runs on the CPU inside Docker, so this can take a few minutes.

Confirm the result:

```sh
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select (select count(*) from catalog.capability) as capabilities, (select count(*) from catalog.capability_embedding) as embeddings"'
```

Both numbers should match (18 after a fresh setup).

Good to know:

- **Re-running is safe.** A capability whose text has not changed is reported as `unchanged` and skipped.
- **Run it again after seeding or updating capabilities.** New and changed ones are not embedded
  automatically.
- **To embed everything again**, add `-- --force` to the command.

### What is embedded

One vector of 1024 numbers per capability, built from these fields: name, capability type,
description, keywords, use cases, category and subcategories, and dependencies. The vectors are stored
in the `catalog.capability_embedding` table; the original values stay in the capability tables.

## 6. Logs

| What | Where |
|---|---|
| Container output | `docker compose logs -f <service>`, e.g. `embedding-server` or `catalog-api` |
| Embedding server events | `logs/embedding-server.log` — per capability: the text, its hash and `embedded` / `unchanged` / `dry_run` / `failed` |
| Embedding run events | `embed.log` — each request to the server and each database insert |

Both log files hold one JSON object per line and never contain the vectors. When the embedding command
is run with `docker compose exec` as above, `embed.log` is written inside the API container; read it
with:

```sh
docker compose --profile app exec catalog-api cat /logs/embed.log
```

## 7. Stop and reset

```sh
docker compose --profile app down        # stop everything; data and the downloaded model are kept
docker compose --profile app up -d       # start again (no rebuild)
docker compose --profile app down -v     # stop and DELETE the database data and the downloaded model
```

After `down -v`, the next start seeds the data again, and the embeddings must be generated again.

## Troubleshooting

| Problem | What to do |
|---|---|
| `port is already allocated` on start | Another program uses that port. Stop it, or for the database change `POSTGRES_PORT` in `.env`. |
| `embedding-server` restarts or exits while loading | Docker has too little memory. Raise it to 6 GB or more and start again. |
| `curl` to port 8000 gives `Empty reply from server` | The model is still loading. Wait for `health: healthy` in `docker compose --profile app ps`. |
| Embedding command says the server could not be reached | The embedding server is not healthy yet, or `-e EMBEDDING_URL=http://embedding-server:8000` was left out. |
| Password change in `.env` has no effect | The database keeps its first password. Use `docker compose --profile app down -v` and start again (deletes data). |
