# Embedding logic

How a stored capability becomes a row in `catalog.capability_embedding`, and how that table is
searched.

## In one line

`npm run embed` reads capabilities from the database → the Python embedding server turns each one into
text and then into a vector → the command inserts the vector, one row per capability.

## Who does what

| Part | File | Job |
|---|---|---|
| Fill command (Node) | `catalog-api/src/embed.ts` | Read from the database, call the server, insert the result |
| Database access (Node) | `catalog-api/src/repository.ts` | `listForEmbedding()`, `capabilityNames()`, `saveEmbedding()` |
| Text and hash (Python) | `embedding-server/capability_text.py` | `embedding_text()`, `content_hash()` |
| Model server (Python) | `embedding-server/app.py` | `POST /v1/capability-embeddings`, runs the model |

The Node side never builds the text. The Python side never touches the database.

## Flow

1. **Fetch.** `listForEmbedding()` loads every capability with its use cases and dependencies and
   returns it as a manifest, with the `content_hash` already stored for it (if any).
2. **Resolve dependency names.** `capabilityNames()` maps dependency ids to names for those in the
   catalogue.
3. **Send.** The command posts 8 capabilities per request to `POST /v1/capability-embeddings`.
4. **Build text.** The server joins the embedded fields into labelled lines (see below).
5. **Hash.** `content_hash` = SHA-256 of `model name + "\n" + text`.
6. **Skip or embed.** Same hash as stored → `unchanged`, no model call. Otherwise the text goes through
   the model and becomes 1024 numbers.
7. **Return.** The server returns one result per capability.
8. **Check.** The command stops if the model name differs from `EMBEDDING_MODEL` or the result count is
   wrong, and rejects any vector that is not 1024 numbers.
9. **Insert.** `saveEmbedding()` inserts the row, or replaces it if the capability already has one.

## Data fetched from the database

Only these fields are used for the text. The manifest sent to the server contains the whole capability,
but the rest is ignored.

| Field in the text | Manifest field | Table and column |
|---|---|---|
| Name | `name` | `capability.name` |
| Type | `capabilityType` | `capability.capability_type` |
| Description | `description` | `capability.description` |
| Keywords | `keywords` | `capability.keywords` |
| Use cases | `supportedUseCases[].title`, `.description` | `capability_use_case.title`, `.description` |
| Category | `x-classification.category` | `capability.classification_category` |
| Subcategories | `x-classification.subcategories` | `capability.classification_subcategories` |
| Depends on | `dependencies[].id` | `capability_dependency.target_id` (shown as the target's `name` when catalogued) |

Also read: `capability.pk` (to link the row) and `capability_embedding.content_hash` (to skip unchanged).

## Text format

Fixed order, one labelled line per field. A line is left out when its value is empty. Underscores in
codes become spaces.

```
Name: <name>
Type: <capability type>
Description: <description>
Keywords: <k1, k2, ...>
Use cases: <title — description; title — description; ...>
Category: <category> / <subcategory, subcategory, ...>
Depends on: <name or id, ...>
```

## Request and response

Request to `POST /v1/capability-embeddings`:

```json
{
  "capabilities": [{ "manifest": { "id": "...", "name": "...", "...": "..." }, "contentHash": "<stored hash or null>" }],
  "dependencyNames": { "<id>": "<name>" },
  "force": false,
  "dryRun": false
}
```

Response:

```json
{
  "model": "microsoft/harrier-oss-v1-0.6b",
  "dimensions": 1024,
  "data": [
    { "id": "...", "contentHash": "...", "unchanged": false, "content": "<the text>", "embedding": [0.05, -0.06, "..."] }
  ]
}
```

`embedding` is `null` when `unchanged` is true or on a dry run.

## Table written: `catalog.capability_embedding`

| Column | Type | Value |
|---|---|---|
| `capability_pk` | `bigint`, primary key, references `capability(pk)` | The capability this vector belongs to |
| `model` | `text` | Model that produced it |
| `content_hash` | `text` | SHA-256 of model name + text |
| `embedding` | `vector(1024)` | The vector |
| `embedded_at` | `timestamptz` | When it was written |

One row per capability. The text itself is not stored; only the hash is. Deleting a capability deletes
its row. An HNSW index on `embedding` uses cosine distance.

Insert statement:

```sql
INSERT INTO catalog.capability_embedding (capability_pk, model, content_hash, embedding, embedded_at)
VALUES ($1, $2, $3, $4::public.vector, now())
ON CONFLICT (capability_pk) DO UPDATE
  SET model = EXCLUDED.model, content_hash = EXCLUDED.content_hash,
      embedding = EXCLUDED.embedding, embedded_at = EXCLUDED.embedded_at
```

The vector is passed as text in pgvector's format: `[0.05029297,-0.059570312,...]`.

## Search: `POST /capabilities/search`

The only reader of the table. It finds the capabilities closest in meaning to a vector; it embeds
nothing itself. Not part of the standard.

1. **Text → vector.** The caller (the recommendation-engine MCP server) sends its use case, written
   in the manifest shape, to the same `POST /v1/capability-embeddings`, with no `contentHash`. The
   query is therefore embedded exactly like a stored capability, with no query prefix.
2. **Vector → capabilities.** The caller posts the vector to `POST /capabilities/search` on the
   catalogue API, one vector per request.

Request:

| Field | Meaning |
|---|---|
| `embedding` | The query vector: exactly 1024 finite numbers. Required |
| `model` | Model that made it. Default: the API's `EMBEDDING_MODEL` |
| `limit` | How many to return, 1 to 100. Default 5 |

Any other field is rejected. The optional `X-Run-Id` header is written to the API's log line.

Response, best first:

```json
{ "results": [{ "id": "stripe/stripe-mcp", "score": 0.71 }] }
```

`score` is the cosine similarity (1 = same direction). No threshold is applied, so an unrelated
vector still gets its nearest capabilities back; the caller decides what is good enough, and reads a
result's full record with `GET /capabilities/{namespace}/{name}`.

Query (`searchByEmbedding()` in `catalog-api/src/repository.ts`):

```sql
SELECT c.id, (1 - (e.embedding <=> $1::public.vector))::float8 AS score
FROM catalog.capability_embedding e
JOIN catalog.capability c ON c.pk = e.capability_pk
WHERE e.model = $2 AND c.lifecycle_status IS DISTINCT FROM 'retired'
ORDER BY e.embedding <=> $1::public.vector
LIMIT $3
```

- **Never returned:** retired capabilities, and capabilities with no row for the model. A capability
  with no lifecycle status is not retired. Deprecated capabilities are returned.
- **Unknown model:** `200` with an empty list.
- **Index.** The HNSW index returns at most `hnsw.ef_search` rows (default 40) before the filters
  apply, so the query raises it to `max(40, limit * 2)` for its own transaction.
- **Errors.** `400` with a `detail` naming the field (wrong length, a value that is not a finite
  number, a bad `limit` or `model`, an unknown field, a body that is not valid JSON); `415` when the
  body is not JSON.
- **Log.** One JSON line per search on the API's standard output: `runId`, `model`, `limit`,
  `results` (count), `durationMs`, `status`. The vector is never logged. Reading a result's record
  with `GET /capabilities/{namespace}/{name}` writes a `read` line with the same `runId`, the `id`,
  `durationMs` and `status` (`ok` or `not_found`), so one tool run can be followed to its last step.

## Example: `ai-platform/incident-triage-agent`

Fields fetched:

```json
{
  "name": "Incident Triage Agent",
  "capabilityType": "agent",
  "description": "Triages production alerts, correlates them with deployments, logs and metrics, and proposes a severity and first response.",
  "x-classification": { "category": "infrastructure_operations", "subcategories": ["infrastructure_operations.incident_response"] },
  "dependencies": [{ "id": "sre/runbook-search" }, { "id": "acme/observability-mcp-server" }]
}
```

It has no keywords or use cases, so those lines are left out. Neither dependency is in the catalogue,
so their ids are used.

Text embedded:

```
Name: Incident Triage Agent
Type: agent
Description: Triages production alerts, correlates them with deployments, logs and metrics, and proposes a severity and first response.
Category: infrastructure operations / infrastructure operations.incident response
Depends on: sre/runbook-search, acme/observability-mcp-server
```

Row stored:

| Column | Value |
|---|---|
| `capability_pk` | `1` |
| `model` | `microsoft/harrier-oss-v1-0.6b` |
| `content_hash` | `70fde951a631675ca6c5d513f3fac80356a1934b3efd385d4ff6ad44a93960d1` |
| `embedding` | `[0.05029297,-0.059570312,-5.4733956e-38,-0.22558594,0.018310547, …]` (1024 numbers, length ≈ 1) |
| `embedded_at` | `2026-12-06 18:22:08+00` |

## Rules worth knowing

- **Re-running is cheap.** Unchanged capabilities are skipped by hash. `--force` embeds everything again;
  `--check` builds the text and hash only and writes nothing.
- **Changing the text format re-embeds everything**, because every hash changes.
- **Changing the model** changes every hash too, and a model with a different vector length needs the
  column recreated (`vector(1024)` in `db/002_embedding.sql`).
- **Stored documents get no instruction prefix.** A future search query must be sent with the model's
  `Instruct: …\nQuery: ` prefix before it is embedded.
- **Not automatic.** Creating or updating a capability does not embed it; run `npm run embed` again.
- **Known wording issue.** Subcategories are stored with the category in front, so the `Category:` line
  repeats it (`infrastructure operations / infrastructure operations.incident response`).
- **Logs.** Each run is recorded in `logs/embed.log` and `logs/embedding-server.log`, linked by `runId`;
  the text and hash are logged, the vector never is.
