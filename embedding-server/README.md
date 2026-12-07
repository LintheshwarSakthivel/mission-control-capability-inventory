# Embedding server

Runs one Hugging Face embedding model and serves it over an OpenAI-style API. The catalogue API
(`catalog-api/`) only knows this server's URL.

Default model: `microsoft/harrier-oss-v1-0.6b` (1024-length vectors, L2-normalised).

## Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /health` | `{ "status": "ok", "model": "...", "dimensions": 1024 }` once the model is loaded |
| `POST /v1/embeddings` | Body `{ "model": "...", "input": "text" \| ["text", ...] }`; returns `data[i].embedding` in input order |
| `POST /v1/capability-embeddings` | Takes capability manifests and returns one text, hash and vector per capability (see below) |

`model` is optional; any value other than the loaded model is rejected with 400.

Texts are embedded exactly as sent. Stored documents need no prefix. A search query must be sent with
the model's instruction prefix already attached, for example:

```
Instruct: Given a web search query, retrieve relevant passages that answer the query
Query: <the user's query>
```

### `POST /v1/capability-embeddings`

Used by `npm run embed` in `catalog-api/`. The server owns the whole conversion: it builds each
capability's text, hashes it and embeds the ones that changed. The caller only stores the result.

Request:

| Field | Meaning |
|---|---|
| `capabilities[].manifest` | The capability as `GET /capabilities` returns it |
| `capabilities[].contentHash` | The hash already stored for it, if any |
| `dependencyNames` | id → name for the dependencies that are in the catalogue |
| `force` | Embed even when the stored hash matches (default `false`) |
| `dryRun` | Build texts and hashes only; do not run the model (default `false`) |

Response: `{ "model": "...", "dimensions": 1024, "data": [...] }`, one entry per capability in request
order:

| Field | Meaning |
|---|---|
| `id` | The capability id |
| `contentHash` | SHA-256 of the model name and the text |
| `unchanged` | `true` when the stored hash matched, so nothing was embedded |
| `content` | The text that was (or would be) embedded |
| `embedding` | The vector, or `null` when unchanged or on a dry run |

The text is built in `capability_text.py` from name, capability type, description, keywords, use cases,
category and subcategories, and dependencies (the name when catalogued, otherwise the id). Changing
that function changes every hash, so every capability is embedded again on the next run.

Tests for it need no model: `python -m unittest`.

## Log

The server appends one JSON object per line to `logs/embedding-server.log` in the repository root
(`LOG_DIR` changes the folder; in Docker it is mounted from the same `logs/` folder).

| Event | When | Fields |
|---|---|---|
| `startup` | Model loaded | `model`, `dimensions`, `loadMs` |
| `request` | `/v1/capability-embeddings` received | `capabilities`, `force`, `dryRun` |
| `capability` | Per capability | `id`, `contentHash`, `content`, `status` (`embedded`, `unchanged`, `dry_run`, `failed`), `dimensions`, `error` |
| `request_end` | Response ready or failed | `embedded`, `unchanged`, `durationMs`, `encodeMs`, `status`, `error` |
| `embeddings` | `/v1/embeddings` call | `texts` (count only), `durationMs`, `status`, `error` |

Every line also has `time`, `service` and `runId`. `runId` is the caller's `X-Run-Id` header (`null`
when absent); `npm run embed` sends one per run and writes the same id to `logs/embed.log`. Vectors
are never logged. If the model fails, the capabilities are logged as `failed` and the request returns
500.

## Settings

| Variable | Default | Where to set it |
|---|---|---|
| `MODEL_ID` | `microsoft/harrier-oss-v1-0.6b` | Direct run: `embedding-server/.env`. Docker: `EMBEDDING_MODEL` in the root `.env`. |
| `HOST` | `127.0.0.1` (`0.0.0.0` in the image) | Direct run: `embedding-server/.env` |
| `PORT` | `8000` | Direct run: `embedding-server/.env`. Docker: `EMBEDDING_PORT` in the root `.env` (the published port). |

`.env.example` lists them; `.env` itself is not committed. A variable already set in the environment
wins over the file.

The catalogue API finds this server through `EMBEDDING_URL` and `EMBEDDING_MODEL` in
`catalog-api/.env`. Keep the model name the same in all three places.

## Run

In Docker, from the repository root:

```sh
docker compose --profile embedding up -d --build embedding-server
```

Directly on the machine (uses the Apple GPU on a Mac):

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # first time only
python app.py
```

The first start downloads about 1.2 GB of model weights from Hugging Face.
