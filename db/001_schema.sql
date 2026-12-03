-- =====================================================================
-- Mission 2 · AI Capability Catalogue
-- Storage for capability manifests as defined by Mission 4
-- "AI Capability Standards: Mission 4 Guidance for Mission 2" v0.1 (draft).
-- Section numbers below refer to that document.
--
-- The API validator (catalog-api/src/manifest) applies the standard's rules
-- and reports its findings (Section 5). The constraints here are a backstop
-- for the rules that can be checked within one row.
-- =====================================================================

BEGIN;

CREATE SCHEMA catalog;
SET search_path = catalog;

-- ---------------------------------------------------------------------
-- Fixed lists (1.2, 2.4, 4.4, 4.5, 4.6)
-- ---------------------------------------------------------------------

CREATE TYPE capability_type  AS ENUM ('skill', 'mcp_server', 'agent');
CREATE TYPE source_type      AS ENUM ('repository', 'registry', 'provider', 'other');
CREATE TYPE publication_kind AS ENUM ('package', 'container_image', 'registry_entry', 'marketplace_entry',
                                      'hosted_endpoint', 'repository', 'other');
CREATE TYPE version_scheme   AS ENUM ('semver', 'pep440', 'calver', 'commit', 'tag', 'floating', 'unversioned', 'other');
CREATE TYPE affiliation      AS ENUM ('internal', 'external');
CREATE TYPE license_scope    AS ENUM ('capability', 'repository');
CREATE TYPE cost_model       AS ENUM ('free', 'included', 'subscription', 'usage_based', 'chargeback', 'other');
-- 4.6: to be confirmed with Mission 3
CREATE TYPE lifecycle_status AS ENUM ('experimental', 'active', 'deprecated', 'retired');
-- [Proposal] 3.6
CREATE TYPE maturity         AS ENUM ('prototype', 'pilot', 'production');
-- 2.4: placeholder names until Mission 3 confirms them
CREATE TYPE risk_tier        AS ENUM ('unassessed', 'low', 'medium', 'high');
CREATE TYPE interface_type   AS ENUM ('mcp', 'a2a', 'openapi', 'agent_skill', 'cli', 'library', 'ui', 'other');
CREATE TYPE runtime_kind     AS ENUM ('local_process', 'container', 'hosted_service', 'agent_host', 'ci_runner', 'other');

-- ---------------------------------------------------------------------
-- Functional categories (2.2) — [Proposal], not yet agreed
-- ---------------------------------------------------------------------

CREATE TABLE category (
  code   text PRIMARY KEY,
  covers text NOT NULL
);

CREATE TABLE subcategory (
  category_code text NOT NULL REFERENCES category (code),
  code          text NOT NULL,
  PRIMARY KEY (category_code, code)
);

-- ---------------------------------------------------------------------
-- Capability: one row per manifest (1, 3)
-- For limitations, NULL = not provided and [] = explicitly none (3.5); setup and
-- dependencies record the same through *_declared.
-- ---------------------------------------------------------------------

CREATE TABLE capability (
  pk                           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- Identity (3.1, 4.1, 4.2)
  -- COLLATE "C": ids are lowercase ASCII (4.1), so sort them byte by byte.
  id                           text COLLATE "C" NOT NULL UNIQUE
                                 CHECK (length(id) <= 128
                                        AND id ~ '^[a-z0-9]+([.-][a-z0-9]+)*/[a-z0-9]+(-[a-z0-9]+)*$'),
  schema_version               text NOT NULL CHECK (schema_version ~ '^\d+\.\d+$'),
  name                         text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 80 AND name = btrim(name)),
  capability_type              capability_type NOT NULL,
  capability_version           text CHECK (capability_version ~ '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'),

  -- Description (1.1, 3.3)
  description                  text CHECK (char_length(description) BETWEEN 20 AND 1024),
  -- For these lists an empty array means "not provided": the standard requires at
  -- least one item when the field is given (checked by the API validator).
  intended_audience            text[] NOT NULL DEFAULT '{}' CHECK (cardinality(intended_audience) <= 10),
  keywords                     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(keywords) <= 30),
  documentation                text CHECK (length(documentation) <= 2048 AND documentation ~ '^https://'),
  limitations                  jsonb CHECK (jsonb_typeof(limitations) = 'array'),

  -- Classification [Proposal] (x-classification, 2.2, 2.3)
  classification_category      text,
  classification_subcategories text[] NOT NULL DEFAULT '{}',  -- [Proposal] rules are reported as warnings

  -- Source (1.1, 3.2)
  source_type                  source_type NOT NULL,
  source_url                   text CHECK (length(source_url) <= 2048 AND source_url ~ '^https://'),
  source_path                  text,
  source_repository_id         text,
  source_status                text,
  source_updated_at            date,
  source_registry              text,
  source_identifier            text,
  source_description           text,

  -- Ownership
  owner_name                   text,
  owner_contact                text CHECK (owner_contact ~ '^https://\S+$' OR owner_contact ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  owner_affiliation            affiliation,

  -- Terms
  license_expression           text,
  license_text                 text,
  license_url                  text CHECK (length(license_url) <= 2048 AND license_url ~ '^https://'),
  license_scope                license_scope,
  cost_model                   cost_model,
  cost_details                 text,
  cost_url                     text CHECK (length(cost_url) <= 2048 AND cost_url ~ '^https://'),

  -- Status
  lifecycle_status             lifecycle_status,
  deprecation_reason           text,
  deprecation_replaced_by      text CHECK (deprecation_replaced_by ~ '^[a-z0-9]+([.-][a-z0-9]+)*/[a-z0-9]+(-[a-z0-9]+)*$'),
  deprecation_sunset_date      date,
  maturity                     maturity,
  last_updated                 date,

  -- Risk (Mission 3 sets the values)
  risk_tier                    risk_tier NOT NULL,
  assessment_reference         jsonb CHECK (jsonb_typeof(assessment_reference) = 'object'),  -- stored as given

  -- Technical: interfaces, runtime and setup entries are in their own tables
  setup_declared               boolean NOT NULL DEFAULT false,  -- true when `setup` was given, even as []
  platform_compatibility       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(platform_compatibility) <= 20),

  -- Structure: dependencies are in their own table; the rest is stored as given
  -- (provisional until Mission 4 shares the full schema)
  dependencies_declared        boolean NOT NULL DEFAULT false,  -- true when `dependencies` was given, even as []
  components                   jsonb CHECK (jsonb_typeof(components) = 'array'),
  parent                       jsonb,
  embedded_components          jsonb CHECK (jsonb_typeof(embedded_components) = 'array'),
  relations                    jsonb CHECK (jsonb_typeof(relations) = 'array'),

  -- Data quality (stored as given; provisional)
  provenance                   jsonb CHECK (jsonb_typeof(provenance) = 'array'),

  -- Extensions: x- fields other than x-classification (accepted, not checked)
  extensions                   jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(extensions) = 'object'),

  -- Full-text search for the API's q parameter (not part of the standard);
  -- kept current by capability_search_vector_trg.
  search_vector                tsvector,

  -- 3.2 conditional rules that fit in one row
  CONSTRAINT source_locatable CHECK (CASE source_type
    WHEN 'repository' THEN source_url IS NOT NULL
    WHEN 'provider'   THEN source_url IS NOT NULL
    WHEN 'registry'   THEN source_registry IS NOT NULL AND source_identifier IS NOT NULL
    WHEN 'other'      THEN source_description IS NOT NULL
  END),
  CONSTRAINT risk_requires_assessment
    CHECK (risk_tier = 'unassessed' OR assessment_reference ? 'id'),
  CONSTRAINT deprecation_requires_reason
    CHECK (lifecycle_status IS NULL OR lifecycle_status NOT IN ('deprecated', 'retired')
           OR deprecation_reason IS NOT NULL),
  CONSTRAINT owner_requires_name
    CHECK (owner_name IS NOT NULL OR (owner_contact IS NULL AND owner_affiliation IS NULL)),
  CONSTRAINT cost_requires_model
    CHECK (cost_model IS NOT NULL OR (cost_details IS NULL AND cost_url IS NULL))
);

-- ---------------------------------------------------------------------
-- List fields. `position` keeps the order of the submitted list, so a
-- finding's location (e.g. /interfaces/0) points at the same entry.
-- ---------------------------------------------------------------------

CREATE TABLE capability_use_case (
  capability_pk bigint NOT NULL REFERENCES capability (pk) ON DELETE CASCADE,
  position      smallint NOT NULL,
  title         text NOT NULL,
  description   text,
  PRIMARY KEY (capability_pk, position)
);

CREATE TABLE capability_publication (
  capability_pk  bigint NOT NULL REFERENCES capability (pk) ON DELETE CASCADE,
  position       smallint NOT NULL,
  kind           publication_kind NOT NULL,
  locator        text NOT NULL,
  native_name    text,
  native_version text,
  version_scheme version_scheme,
  status         text,
  status_message text,
  updated_at     date,
  verified_by    text,
  PRIMARY KEY (capability_pk, position)
);

CREATE TABLE capability_interface (
  capability_pk bigint NOT NULL REFERENCES capability (pk) ON DELETE CASCADE,
  position      smallint NOT NULL,
  type          interface_type,
  transport     text,
  spec_version  text,
  contract_ref  text CHECK (length(contract_ref) <= 2048 AND contract_ref ~ '^https://'),
  description   text,
  inputs        jsonb,  -- stored as given
  outputs       jsonb,  -- stored as given
  PRIMARY KEY (capability_pk, position),
  CONSTRAINT contract_ref_required CHECK (type IS NULL OR type NOT IN ('a2a', 'openapi') OR contract_ref IS NOT NULL)
);

CREATE TABLE capability_runtime (
  capability_pk bigint NOT NULL REFERENCES capability (pk) ON DELETE CASCADE,
  position      smallint NOT NULL,
  kind          runtime_kind,
  detail        text,
  PRIMARY KEY (capability_pk, position)
);

CREATE TABLE capability_setup (
  capability_pk bigint NOT NULL REFERENCES capability (pk) ON DELETE CASCADE,
  position      smallint NOT NULL,
  name          text,
  description   text,
  secret        boolean,
  required      boolean,
  PRIMARY KEY (capability_pk, position)
);

CREATE TABLE capability_dependency (
  capability_pk bigint NOT NULL REFERENCES capability (pk) ON DELETE CASCADE,
  position      smallint NOT NULL,
  -- An id link (4.2 rule 6). Not a foreign key: the target may not be catalogued yet.
  target_id     text NOT NULL CHECK (target_id ~ '^[a-z0-9]+([.-][a-z0-9]+)*/[a-z0-9]+(-[a-z0-9]+)*$'),
  PRIMARY KEY (capability_pk, position)
);

-- ---------------------------------------------------------------------
-- Indexes: the filters in 2.4 and the consistency checks in 5.3
-- ---------------------------------------------------------------------

CREATE INDEX capability_type_idx        ON capability (capability_type);
CREATE INDEX capability_lifecycle_idx   ON capability (lifecycle_status);
CREATE INDEX capability_maturity_idx    ON capability (maturity);
CREATE INDEX capability_risk_idx        ON capability (risk_tier);
CREATE INDEX capability_affiliation_idx ON capability (owner_affiliation);
CREATE INDEX capability_cost_idx        ON capability (cost_model);
CREATE INDEX capability_source_type_idx ON capability (source_type);
CREATE INDEX capability_category_idx    ON capability (classification_category);
CREATE INDEX capability_platform_idx    ON capability USING gin (platform_compatibility);
CREATE INDEX capability_source_idx      ON capability (source_url, source_path);       -- DUPLICATE_SOURCE
CREATE INDEX capability_repository_idx  ON capability (source_repository_id);         -- 4.3 matching
CREATE INDEX capability_components_idx  ON capability USING gin (components jsonb_path_ops);  -- PARENT_CHILD_MISMATCH
CREATE INDEX capability_interface_type_idx ON capability_interface (type, capability_pk);
CREATE INDEX capability_runtime_kind_idx   ON capability_runtime (kind, capability_pk);
CREATE INDEX capability_publication_idx    ON capability_publication (kind, locator);  -- DUPLICATE_PUBLICATION
CREATE INDEX capability_dependency_idx     ON capability_dependency (target_id);
CREATE INDEX capability_search_idx         ON capability USING gin (search_vector);

-- ---------------------------------------------------------------------
-- Search: id and name weigh most, then keywords and owner, then description
-- ---------------------------------------------------------------------

CREATE FUNCTION capability_search_vector() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector :=
       setweight(to_tsvector('english', NEW.name), 'A')
    || setweight(to_tsvector('simple', replace(NEW.id, '/', ' ')), 'A')
    || setweight(to_tsvector('english', array_to_string(NEW.keywords, ' ')), 'B')
    || setweight(to_tsvector('simple', coalesce(NEW.owner_name, '')), 'B')
    || setweight(to_tsvector('english', coalesce(NEW.description, '')), 'C');
  RETURN NEW;
END $$;

CREATE TRIGGER capability_search_vector_trg
  BEFORE INSERT OR UPDATE ON capability
  FOR EACH ROW EXECUTE FUNCTION capability_search_vector();

-- ---------------------------------------------------------------------
-- [Proposal] category list (2.2)
-- ---------------------------------------------------------------------

INSERT INTO category (code, covers) VALUES
  ('software_engineering',        'Building, reviewing, and shipping software'),
  ('data_analytics',              'Querying, transforming, and analysing data'),
  ('knowledge_retrieval',         'Finding and condensing information'),
  ('document_processing',         'Reading, extracting from, and producing documents'),
  ('web_browser',                 'Interacting with web pages'),
  ('infrastructure_operations',   'Running and operating systems'),
  ('security_compliance',         'Security and policy assurance'),
  ('content_creation',            'Creating written and media content'),
  ('communication_collaboration', 'Team communication and coordination'),
  ('business_operations',         'Business functions'),
  ('ai_engineering',              'Building and operating AI systems'),
  ('other',                       'Nothing above fits');

INSERT INTO subcategory (category_code, code)
SELECT v.category_code, unnest(v.codes)
FROM (VALUES
  ('software_engineering',        ARRAY['code_generation', 'code_review', 'testing', 'debugging', 'refactoring',
                                        'documentation', 'version_control', 'ci_cd', 'other']),
  ('data_analytics',              ARRAY['data_query', 'data_transformation', 'visualization', 'reporting',
                                        'data_quality', 'other']),
  ('knowledge_retrieval',         ARRAY['web_search', 'enterprise_search', 'rag', 'summarization', 'translation', 'other']),
  ('document_processing',         ARRAY['parsing', 'ocr', 'generation', 'conversion', 'other']),
  ('web_browser',                 ARRAY['browser_automation', 'web_scraping', 'web_testing', 'other']),
  ('infrastructure_operations',   ARRAY['cloud_management', 'observability', 'incident_response', 'deployment',
                                        'database_administration', 'other']),
  ('security_compliance',         ARRAY['vulnerability_scanning', 'secrets_management', 'policy_compliance',
                                        'identity_access', 'other']),
  ('content_creation',            ARRAY['writing', 'design', 'image_generation', 'audio_video', 'presentation', 'other']),
  ('communication_collaboration', ARRAY['messaging', 'email', 'meetings', 'project_management', 'other']),
  ('business_operations',         ARRAY['sales_crm', 'finance', 'hr', 'customer_support', 'legal', 'other']),
  ('ai_engineering',              ARRAY['agent_orchestration', 'model_evaluation', 'prompt_management',
                                        'model_serving', 'memory_context', 'other'])
) AS v (category_code, codes);

COMMIT;
