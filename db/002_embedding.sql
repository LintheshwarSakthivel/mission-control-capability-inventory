-- =====================================================================
-- Mission 2 · AI Capability Catalogue
-- Embeddings for meaning-based search (not part of the Mission 4 standard).
--
-- Needs the pgvector extension, so the database image is pgvector/pgvector:pg16.
-- Runs after 001_schema.sql on a fresh volume; apply it with psql to a database
-- that already exists.
-- =====================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;  -- installs into public
SET search_path = catalog, public;

-- One embedding per capability. No row = not embedded yet.
-- Embedded text, in order: name, description, capability_type, keywords, use cases
-- (title + description), dependencies (target name, else id), classification_category,
-- classification_subcategories. `integrations` is not in the schema yet and is left out.
CREATE TABLE capability_embedding (
  capability_pk bigint PRIMARY KEY REFERENCES capability (pk) ON DELETE CASCADE,
  model         text NOT NULL,          -- e.g. 'microsoft/harrier-oss-v1-0.6b'
  content_hash  text NOT NULL,          -- hash of the embedded text; detects stale rows
  embedding     vector(1024) NOT NULL,  -- length fixed by the model
  embedded_at   timestamptz NOT NULL DEFAULT now()
);

-- Vectors are L2-normalised, so cosine distance (<=>) is the right metric.
CREATE INDEX capability_embedding_hnsw_idx
  ON capability_embedding USING hnsw (embedding vector_cosine_ops);

COMMIT;
