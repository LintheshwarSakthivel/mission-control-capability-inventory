// Stores manifests in the normalized tables and reads them back in the
// standard's manifest shape. Only validated manifests are written.
import {
  Prisma,
  type affiliation,
  type capability_type,
  type cost_model,
  type interface_type,
  type license_scope,
  type lifecycle_status,
  type maturity,
  type publication_kind,
  type risk_tier,
  type runtime_kind,
  type source_type,
  type version_scheme,
} from '../generated/client.js'
import { prisma } from './db.js'
import { linkId, type Catalogue } from './manifest/consistency.js'
import { isObject, type Manifest } from './manifest/types.js'

const CHILDREN = {
  capability_use_case: { orderBy: { position: 'asc' } },
  capability_publication: { orderBy: { position: 'asc' } },
  capability_interface: { orderBy: { position: 'asc' } },
  capability_runtime: { orderBy: { position: 'asc' } },
  capability_setup: { orderBy: { position: 'asc' } },
  capability_dependency: { orderBy: { position: 'asc' } },
} satisfies Prisma.capabilityInclude

type Row = Prisma.capabilityGetPayload<{ include: typeof CHILDREN }>

// ---------------------------------------------------------------------
// Manifest -> rows
// ---------------------------------------------------------------------

const obj = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {})
const entries = (value: unknown) => (Array.isArray(value) ? value : []).map(obj)
const text = (value: unknown) => (typeof value === 'string' ? value : null)
const bool = (value: unknown) => (typeof value === 'boolean' ? value : null)
const texts = (value: unknown) => (Array.isArray(value) ? (value as string[]) : [])
const day = (value: unknown) => (typeof value === 'string' ? new Date(`${value}T00:00:00Z`) : null)
const json = (value: unknown) => (value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue))

// x-classification [Proposal] goes into its own columns when it has the
// proposed shape; anything else is kept as given with the other x- fields.
function classificationColumns(value: unknown) {
  if (!isObject(value)) return undefined
  const { category, subcategories, ...rest } = value
  const proposedShape = Object.keys(rest).length === 0
    && (category === undefined || typeof category === 'string')
    && (subcategories === undefined || (Array.isArray(subcategories) && subcategories.every((s) => typeof s === 'string')))
  return proposedShape ? { category: text(category), subcategories: texts(subcategories) } : undefined
}

function columns(m: Manifest) {
  const source = obj(m.source)
  const owner = obj(m.owner)
  const license = obj(m.license)
  const cost = obj(m.costInformation)
  const deprecation = obj(m.deprecation)
  const classification = classificationColumns(m['x-classification'])
  const extensions = Object.fromEntries(
    Object.entries(m).filter(([key]) => key.startsWith('x-') && !(key === 'x-classification' && classification)))

  return {
    id: m.id as string,
    schema_version: m.schemaVersion as string,
    name: m.name as string,
    capability_type: m.capabilityType as capability_type,
    capability_version: text(m.capabilityVersion),
    description: text(m.description),
    intended_audience: texts(m.intendedAudience),
    keywords: texts(m.keywords),
    documentation: text(m.documentation),
    limitations: json(m.limitations),
    classification_category: classification?.category ?? null,
    classification_subcategories: classification?.subcategories ?? [],
    source_type: source.type as source_type,
    source_url: text(source.url),
    source_path: text(source.path),
    source_repository_id: text(source.repositoryId),
    source_status: text(source.status),
    source_updated_at: day(source.updatedAt),
    source_registry: text(source.registry),
    source_identifier: text(source.identifier),
    source_description: text(source.description),
    owner_name: text(owner.name),
    owner_contact: text(owner.contact),
    owner_affiliation: (owner.affiliation ?? null) as affiliation | null,
    license_expression: text(license.expression),
    license_text: text(license.text),
    license_url: text(license.url),
    license_scope: (license.scope ?? null) as license_scope | null,
    cost_model: (cost.model ?? null) as cost_model | null,
    cost_details: text(cost.details),
    cost_url: text(cost.url),
    lifecycle_status: (m.lifecycleStatus ?? null) as lifecycle_status | null,
    deprecation_reason: text(deprecation.reason),
    deprecation_replaced_by: text(deprecation.replacedBy),
    deprecation_sunset_date: day(deprecation.sunsetDate),
    maturity: (m.maturity ?? null) as maturity | null,
    last_updated: day(m.lastUpdated),
    risk_tier: m.riskTier as risk_tier,
    assessment_reference: json(m.assessmentReference),
    setup_declared: Array.isArray(m.setup),
    platform_compatibility: texts(m.platformCompatibility),
    dependencies_declared: Array.isArray(m.dependencies),
    components: json(m.components),
    parent: json(m.parent),
    embedded_components: json(m.embeddedComponents),
    relations: json(m.relations),
    provenance: json(m.provenance),
    extensions: extensions as Prisma.InputJsonValue,
  }
}

function children(m: Manifest) {
  return {
    capability_use_case: entries(m.supportedUseCases).map((u, position) => ({
      position, title: u.title as string, description: text(u.description),
    })),
    capability_publication: entries(m.publications).map((p, position) => ({
      position,
      kind: p.kind as publication_kind,
      locator: p.locator as string,
      native_name: text(p.nativeName),
      native_version: text(p.nativeVersion),
      version_scheme: (p.versionScheme ?? null) as version_scheme | null,
      status: text(p.status),
      status_message: text(p.statusMessage),
      updated_at: day(p.updatedAt),
      verified_by: text(p.verifiedBy),
    })),
    capability_interface: entries(m.interfaces).map((i, position) => ({
      position,
      type: (i.type ?? null) as interface_type | null,
      transport: text(i.transport),
      spec_version: text(i.specVersion),
      contract_ref: text(i.contractRef),
      description: text(i.description),
      inputs: json(i.inputs),
      outputs: json(i.outputs),
    })),
    capability_runtime: entries(m.runtime).map((r, position) => ({
      position, kind: (r.kind ?? null) as runtime_kind | null, detail: text(r.detail),
    })),
    capability_setup: entries(m.setup).map((s, position) => ({
      position, name: text(s.name), description: text(s.description), secret: bool(s.secret), required: bool(s.required),
    })),
    capability_dependency: entries(m.dependencies).map((d, position) => ({ position, target_id: d.id as string })),
  }
}

const createChildren = (m: Manifest) =>
  Object.fromEntries(Object.entries(children(m)).map(([table, data]) => [table, { createMany: { data } }]))

// ---------------------------------------------------------------------
// Rows -> manifest (field order follows the field groups in 1.1)
// ---------------------------------------------------------------------

const isoDay = (d: Date | null) => d?.toISOString().slice(0, 10)
const listOrNone = <T>(list: T[]) => (list.length ? list : undefined)
const fromJson = (value: Prisma.JsonValue | null) => (value === null ? undefined : value)

// Drops null and undefined values; returns undefined when nothing is left.
function compact(o: Record<string, unknown>) {
  const kept = Object.entries(o).filter(([, v]) => v !== null && v !== undefined)
  return kept.length ? Object.fromEntries(kept) : undefined
}

export function toManifest(r: Row): Manifest {
  const extensions = obj(r.extensions)
  const { 'x-classification': storedClassification, ...otherExtensions } = extensions
  return compact({
    schemaVersion: r.schema_version,
    id: r.id,
    name: r.name,
    capabilityType: r.capability_type,
    capabilityVersion: r.capability_version,
    description: r.description,
    supportedUseCases: listOrNone(r.capability_use_case.map((u) => compact({ title: u.title, description: u.description }))),
    intendedAudience: listOrNone(r.intended_audience),
    keywords: listOrNone(r.keywords),
    documentation: r.documentation,
    limitations: fromJson(r.limitations),
    'x-classification': compact({
      category: r.classification_category,
      subcategories: listOrNone(r.classification_subcategories),
    }) ?? storedClassification,
    source: compact({
      type: r.source_type,
      url: r.source_url,
      path: r.source_path,
      repositoryId: r.source_repository_id,
      status: r.source_status,
      updatedAt: isoDay(r.source_updated_at),
      registry: r.source_registry,
      identifier: r.source_identifier,
      description: r.source_description,
    }),
    publications: listOrNone(r.capability_publication.map((p) => compact({
      kind: p.kind,
      locator: p.locator,
      nativeName: p.native_name,
      nativeVersion: p.native_version,
      versionScheme: p.version_scheme,
      status: p.status,
      statusMessage: p.status_message,
      updatedAt: isoDay(p.updated_at),
      verifiedBy: p.verified_by,
    }))),
    owner: compact({ name: r.owner_name, contact: r.owner_contact, affiliation: r.owner_affiliation }),
    license: compact({ expression: r.license_expression, text: r.license_text, url: r.license_url, scope: r.license_scope }),
    costInformation: compact({ model: r.cost_model, details: r.cost_details, url: r.cost_url }),
    lifecycleStatus: r.lifecycle_status,
    deprecation: compact({
      reason: r.deprecation_reason,
      replacedBy: r.deprecation_replaced_by,
      sunsetDate: isoDay(r.deprecation_sunset_date),
    }),
    maturity: r.maturity,
    lastUpdated: isoDay(r.last_updated),
    riskTier: r.risk_tier,
    assessmentReference: fromJson(r.assessment_reference),
    interfaces: listOrNone(r.capability_interface.map((i) => compact({
      type: i.type,
      transport: i.transport,
      specVersion: i.spec_version,
      contractRef: i.contract_ref,
      description: i.description,
      inputs: fromJson(i.inputs),
      outputs: fromJson(i.outputs),
    }) ?? {})),
    runtime: listOrNone(r.capability_runtime.map((rt) => compact({ kind: rt.kind, detail: rt.detail }) ?? {})),
    setup: r.setup_declared
      ? r.capability_setup.map((s) => compact({ name: s.name, description: s.description, secret: s.secret, required: s.required }) ?? {})
      : undefined,
    platformCompatibility: listOrNone(r.platform_compatibility),
    dependencies: r.dependencies_declared ? r.capability_dependency.map((d) => ({ id: d.target_id })) : undefined,
    components: fromJson(r.components),
    parent: fromJson(r.parent),
    embeddedComponents: fromJson(r.embedded_components),
    relations: fromJson(r.relations),
    provenance: fromJson(r.provenance),
    ...otherExtensions,
  }) ?? {}
}

// ---------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------

// The filters in 2.4, plus capability type and the [Proposal] category.
export interface Filters {
  capabilityType?: string
  category?: string
  interfaceType?: string
  runtimeKind?: string
  affiliation?: string
  lifecycleStatus?: string
  maturity?: string
  costModel?: string
  riskTier?: string
  sourceType?: string
  platform?: string
}

// Search considers at most this many of the best matches.
const SEARCH_LIMIT = 1000

export async function listCapabilities(f: Filters, limit: number, offset: number, q?: string) {
  const where: Prisma.capabilityWhereInput = {
    capability_type: f.capabilityType as capability_type | undefined,
    classification_category: f.category,
    owner_affiliation: f.affiliation as affiliation | undefined,
    lifecycle_status: f.lifecycleStatus as lifecycle_status | undefined,
    maturity: f.maturity as maturity | undefined,
    cost_model: f.costModel as cost_model | undefined,
    risk_tier: f.riskTier as risk_tier | undefined,
    source_type: f.sourceType as source_type | undefined,
    platform_compatibility: f.platform ? { has: f.platform } : undefined,
    capability_interface: f.interfaceType ? { some: { type: f.interfaceType as interface_type } } : undefined,
    capability_runtime: f.runtimeKind ? { some: { kind: f.runtimeKind as runtime_kind } } : undefined,
  }

  if (q === undefined) {
    const [total, rows] = await prisma.$transaction([
      prisma.capability.count({ where }),
      prisma.capability.findMany({ where, include: CHILDREN, orderBy: { id: 'asc' }, skip: offset, take: limit }),
    ])
    return { total, manifests: rows.map(toManifest) }
  }

  // search_vector is a tsvector, which Prisma models can't query: rank the
  // matches in SQL, apply the filters through Prisma, then load one page.
  const matches = await prisma.$queryRaw<{ pk: bigint }[]>`
    SELECT pk
    FROM catalog.capability, websearch_to_tsquery('english', ${q}) AS query
    WHERE search_vector @@ query
    ORDER BY ts_rank(search_vector, query) DESC, id
    LIMIT ${SEARCH_LIMIT}`
  const rank = new Map(matches.map((m, i) => [m.pk, i]))
  const byRank = (a: { pk: bigint }, b: { pk: bigint }) => rank.get(a.pk)! - rank.get(b.pk)!
  const filtered = await prisma.capability.findMany({ where: { ...where, pk: { in: [...rank.keys()] } }, select: { pk: true } })
  const page = filtered.sort(byRank).slice(offset, offset + limit).map((r) => r.pk)
  const rows = await prisma.capability.findMany({ where: { pk: { in: page } }, include: CHILDREN })
  return { total: filtered.length, manifests: rows.sort(byRank).map(toManifest) }
}

// Health check: the database answers a query.
export async function databaseReachable() {
  try {
    await prisma.$queryRaw`SELECT 1`
    return true
  } catch (error) {
    console.error('Database health check failed', error)
    return false
  }
}

export async function getCapability(id: string) {
  const row = await prisma.capability.findUnique({ where: { id }, include: CHILDREN })
  return row ? toManifest(row) : undefined
}

export async function createCapability(m: Manifest) {
  const row = await prisma.capability.create({ data: { ...columns(m), ...createChildren(m) }, include: CHILDREN })
  return toManifest(row)
}

// Replaces a stored record with a validated manifest (same id).
export async function replaceCapability(m: Manifest) {
  const row = await prisma.$transaction(async (tx) => {
    const { pk } = await tx.capability.findUniqueOrThrow({ where: { id: m.id as string }, select: { pk: true } })
    const where = { capability_pk: pk }
    await tx.capability_use_case.deleteMany({ where })
    await tx.capability_publication.deleteMany({ where })
    await tx.capability_interface.deleteMany({ where })
    await tx.capability_runtime.deleteMany({ where })
    await tx.capability_setup.deleteMany({ where })
    await tx.capability_dependency.deleteMany({ where })
    return tx.capability.update({ where: { pk }, data: { ...columns(m), ...createChildren(m) }, include: CHILDREN })
  })
  return toManifest(row)
}

export async function listCategories() {
  return prisma.category.findMany({
    include: { subcategory: { orderBy: { code: 'asc' } } },
    orderBy: { code: 'asc' },
  })
}

// ---------------------------------------------------------------------
// Embeddings (db/002_embedding.sql). The embedding server builds the text and
// the vector; this only reads what it needs and stores what it returns.
// ---------------------------------------------------------------------

// Every capability as a manifest, with the hash of the text its stored vector
// was made from (undefined when it has no vector yet).
export async function listForEmbedding() {
  const rows = await prisma.capability.findMany({
    include: { ...CHILDREN, capability_embedding: { select: { content_hash: true } } },
    orderBy: { id: 'asc' },
  })
  return rows.map((r) => ({ pk: r.pk, manifest: toManifest(r), contentHash: r.capability_embedding?.content_hash }))
}

// id -> name for those of the given ids that are in the catalogue.
export async function capabilityNames(ids: string[]) {
  if (!ids.length) return {}
  const rows = await prisma.capability.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
  return Object.fromEntries(rows.map((r) => [r.id, r.name]))
}

// Inserts or replaces a capability's vector. Raw SQL: Prisma cannot write the vector type.
export async function saveEmbedding(pk: bigint, model: string, contentHash: string, embedding: number[]) {
  await prisma.$executeRaw`
    INSERT INTO catalog.capability_embedding (capability_pk, model, content_hash, embedding, embedded_at)
    VALUES (${pk}, ${model}, ${contentHash}, ${JSON.stringify(embedding)}::public.vector, now())
    ON CONFLICT (capability_pk) DO UPDATE
      SET model = EXCLUDED.model, content_hash = EXCLUDED.content_hash,
          embedding = EXCLUDED.embedding, embedded_at = EXCLUDED.embedded_at`
}

// Must match vector(1024) in db/002_embedding.sql.
export const EMBEDDING_DIMENSIONS = 1024

export interface SearchResult {
  id: string
  score: number
}

// The capabilities closest in meaning to a vector, best first. score is the cosine
// similarity (1 = same direction). Left out: retired capabilities, and vectors made
// by another model, which are not comparable. A capability with no lifecycle status
// is not retired, hence IS DISTINCT FROM.
export async function searchByEmbedding(embedding: number[], model: string, limit: number): Promise<SearchResult[]> {
  const vector = JSON.stringify(embedding)
  return prisma.$transaction(async (tx) => {
    // The HNSW index returns at most hnsw.ef_search rows (default 40) before the
    // filters below apply; raised for this transaction only.
    await tx.$executeRaw`SELECT set_config('hnsw.ef_search', ${String(Math.max(40, limit * 2))}, true)`
    return tx.$queryRaw<SearchResult[]>`
      SELECT c.id, (1 - (e.embedding <=> ${vector}::public.vector))::float8 AS score
      FROM catalog.capability_embedding e
      JOIN catalog.capability c ON c.pk = e.capability_pk
      WHERE e.model = ${model} AND c.lifecycle_status IS DISTINCT FROM 'retired'
      ORDER BY e.embedding <=> ${vector}::public.vector
      LIMIT ${limit}`
  })
}

// Lookups for the consistency checks (5.3).
export const catalogue: Catalogue = {
  async exists(id) {
    return (await prisma.capability.count({ where: { id } })) > 0
  },
  async linked(ids) {
    if (!ids.length) return []
    const rows = await prisma.capability.findMany({
      where: { id: { in: ids } },
      select: { id: true, lifecycle_status: true, parent: true, components: true },
    })
    return rows.map((r) => ({
      id: r.id,
      lifecycleStatus: r.lifecycle_status,
      parentId: linkId(r.parent),
      componentIds: (Array.isArray(r.components) ? r.components : []).map(linkId).filter((x): x is string => x !== undefined),
    }))
  },
  async sameSource(url, path, excludeId) {
    const rows = await prisma.capability.findMany({
      where: { source_url: url, source_path: path ?? null, id: { not: excludeId } },
      select: { id: true },
    })
    return rows.map((r) => r.id)
  },
  async samePublications(publications, excludeId) {
    if (!publications.length) return []
    const rows = await prisma.capability_publication.findMany({
      where: {
        OR: publications.map((p) => ({ kind: p.kind as publication_kind, locator: p.locator })),
        capability: { id: { not: excludeId } },
      },
      select: { kind: true, locator: true, capability: { select: { id: true } } },
    })
    return rows.map((r) => ({ id: r.capability.id, kind: r.kind, locator: r.locator }))
  },
  async listingAsComponent(id) {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM catalog.capability
      WHERE id <> ${id}
        AND (components @> ${JSON.stringify([id])}::jsonb OR components @> ${JSON.stringify([{ id }])}::jsonb)`
    return rows.map((r) => r.id)
  },
  async claimingAsParent(id) {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM catalog.capability
      WHERE id <> ${id} AND (parent = to_jsonb(${id}::text) OR parent->>'id' = ${id})`
    return rows.map((r) => r.id)
  },
  async categories() {
    const rows = await listCategories()
    return new Map(rows.map((c) => [c.code, new Set(c.subcategory.map((s) => s.code))]))
  },
}
