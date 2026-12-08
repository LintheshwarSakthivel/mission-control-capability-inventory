// REST API for capability manifests (Mission 4 standard v0.1). Contract: openapi.yaml.
// Manifests are accepted as YAML or JSON (1) and validated before they are stored (5).
import express, { type NextFunction, type Request, type Response } from 'express'
import { Prisma } from '../generated/client.js'
import { completeness } from './manifest/completeness.js'
import { parseManifest, type ParseResult } from './manifest/parse.js'
import {
  AFFILIATIONS, CAPABILITY_TYPES, COST_MODELS, INTERFACE_TYPES, LIFECYCLE_STATUSES,
  MATURITY_LEVELS, RISK_TIERS, RUNTIME_KINDS, SOURCE_TYPES,
} from './manifest/structure.js'
import { ID_PATTERN, type Finding } from './manifest/types.js'
import { validateManifest } from './manifest/validate.js'
import {
  catalogue, createCapability, databaseReachable, EMBEDDING_DIMENSIONS, getCapability, listCapabilities, listCategories,
  replaceCapability, searchByEmbedding,
  type Filters,
} from './repository.js'

const MANIFEST_MEDIA_TYPES = ['application/yaml', 'application/x-yaml', 'text/yaml', 'text/x-yaml', 'application/json']

// RFC 9457 problem details; validation failures carry their findings.
class Problem extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    readonly detail?: string,
    readonly findings?: Finding[],
  ) {
    super(detail ?? title)
  }
}

const badRequest = (detail: string) => new Problem(400, 'Invalid request', detail)
const notFound = (id: string) => new Problem(404, 'Not found', `No capability with id ${id}`)

// ---------------------------------------------------------------------
// Query parameters
// ---------------------------------------------------------------------

const ENUM_FILTERS: Record<string, string[]> = {
  capabilityType: CAPABILITY_TYPES,
  interfaceType: INTERFACE_TYPES,
  runtimeKind: RUNTIME_KINDS,
  affiliation: AFFILIATIONS,
  lifecycleStatus: LIFECYCLE_STATUSES,
  maturity: MATURITY_LEVELS,
  costModel: COST_MODELS,
  riskTier: RISK_TIERS,
  sourceType: SOURCE_TYPES,
}
const TEXT_FILTERS = ['category', 'platform']
const LIST_PARAMETERS = new Set([...Object.keys(ENUM_FILTERS), ...TEXT_FILTERS, 'q', 'limit', 'offset'])

function queryValue(req: Request, key: string): string | undefined {
  const value = req.query[key]
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string') throw badRequest(`${key} must be given once`)
  return value
}

function queryInt(req: Request, key: string, fallback: number, min: number, max: number) {
  const value = queryValue(req, key)
  if (value === undefined) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${key} must be an integer from ${min} to ${max}`)
  return n
}

function listFilters(req: Request): Filters {
  const unknown = Object.keys(req.query).filter((key) => !LIST_PARAMETERS.has(key))
  if (unknown.length) throw badRequest(`Unknown query parameter(s): ${unknown.join(', ')}`)
  const filters: Record<string, string | undefined> = {}
  for (const [key, allowed] of Object.entries(ENUM_FILTERS)) {
    const value = queryValue(req, key)
    if (value !== undefined && !allowed.includes(value)) throw badRequest(`${key} must be one of: ${allowed.join(', ')}`)
    filters[key] = value
  }
  for (const key of TEXT_FILTERS) filters[key] = queryValue(req, key)
  return filters
}

function pathId(req: Request) {
  const { namespace, name } = req.params as { namespace: string; name: string }
  const id = `${namespace}/${name}`
  if (!ID_PATTERN.test(id)) throw notFound(id)
  return id
}

// ---------------------------------------------------------------------
// Manifest bodies
// ---------------------------------------------------------------------

function readManifest(req: Request): ParseResult & { manifest: NonNullable<ParseResult['manifest']> } {
  if (!req.is(MANIFEST_MEDIA_TYPES)) {
    throw new Problem(415, 'Unsupported media type', `Send the manifest as YAML (application/yaml) or JSON (application/json)`)
  }
  const parsed = parseManifest(typeof req.body === 'string' ? req.body : '')
  if (!parsed.manifest) throw new Problem(422, 'Manifest is not valid', 'The manifest could not be read', parsed.findings)
  return parsed as ParseResult & { manifest: NonNullable<ParseResult['manifest']> }
}

// Adds the line and column in the submitted file to each finding (5.4).
function withLines(findings: Finding[], parsed: ParseResult) {
  return findings.map((f) => (f.location !== undefined && f.line === undefined ? { ...f, ...parsed.locate(f.location) } : f))
}

function rejectIfInvalid(valid: boolean, findings: Finding[]) {
  if (valid) return
  const errors = findings.filter((f) => f.severity === 'error')
  const onlyDuplicate = errors.every((f) => f.code === 'DUPLICATE_ID')
  throw new Problem(onlyDuplicate ? 409 : 422, 'Manifest is not valid',
    `${errors.length} error(s); the record was not stored`, findings)
}

// ---------------------------------------------------------------------
// Meaning-based search (not part of the standard)
// ---------------------------------------------------------------------

const SEARCH_FIELDS = new Set(['embedding', 'model', 'limit'])
const DEFAULT_SEARCH_LIMIT = 5
const MAX_SEARCH_LIMIT = 100

// The checked body of a search. Each message names the field, because the caller
// (an MCP tool) passes it on as it is.
function searchRequest(req: Request) {
  if (!req.is('application/json')) throw new Problem(415, 'Unsupported media type', 'Send the search as JSON (application/json)')
  const body: unknown = req.body
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest('The body must be a JSON object')
  const unknown = Object.keys(body).filter((key) => !SEARCH_FIELDS.has(key))
  if (unknown.length) throw badRequest(`Unknown field(s): ${unknown.join(', ')}`)
  const { embedding, model, limit } = body as Record<string, unknown>

  if (embedding === undefined) throw badRequest('embedding is required')
  if (!Array.isArray(embedding)) throw badRequest(`embedding must be an array of ${EMBEDDING_DIMENSIONS} numbers`)
  if (embedding.length !== EMBEDDING_DIMENSIONS) {
    throw badRequest(`embedding must hold ${EMBEDDING_DIMENSIONS} numbers, got ${embedding.length}`)
  }
  const bad = embedding.findIndex((n) => typeof n !== 'number' || !Number.isFinite(n))
  if (bad !== -1) throw badRequest(`embedding[${bad}] is not a finite number`)
  if (model !== undefined && (typeof model !== 'string' || !model)) throw badRequest('model must be a non-empty string')
  if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT)) {
    throw badRequest(`limit must be an integer from 1 to ${MAX_SEARCH_LIMIT}`)
  }
  return {
    embedding: embedding as number[],
    model: (model as string | undefined) ?? process.env.EMBEDDING_MODEL ?? 'microsoft/harrier-oss-v1-0.6b',
    limit: (limit as number | undefined) ?? DEFAULT_SEARCH_LIMIT,
  }
}

// One JSON line on standard output (logs/api.log under run.sh, `docker logs` under
// Compose) per search and per read of one record: the calls an MCP tool run makes.
// runId is the caller's X-Run-Id header, which links the line to the caller's own
// log and the embedding server's. The vector is never logged.
function log(event: 'search' | 'read', req: Request, fields: Record<string, unknown>) {
  const runId = req.get('x-run-id') || null
  console.log(JSON.stringify({ time: new Date().toISOString(), service: 'catalog-api', event, runId, ...fields }))
}

// ---------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------

export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  const manifestBody = express.text({ type: MANIFEST_MEDIA_TYPES, limit: '1mb' })

  app.get('/health', async (_req, res) => {
    if (!await databaseReachable()) throw new Problem(503, 'Database unavailable')
    res.json({ status: 'ok', database: 'ok' })
  })

  // Without q: ordered by id. With q: full-text search, ordered by relevance.
  app.get('/capabilities', async (req, res) => {
    const filters = listFilters(req)
    const q = queryValue(req, 'q')
    if (q !== undefined && q.length > 200) throw badRequest('q must be at most 200 characters')
    const limit = queryInt(req, 'limit', 20, 1, 100)
    const offset = queryInt(req, 'offset', 0, 0, 1_000_000)
    const { total, manifests } = await listCapabilities(filters, limit, offset, q)
    res.json({
      data: manifests.map((manifest) => ({ manifest, completeness: completeness(manifest) })),
      page: { limit, offset, total },
    })
  })

  app.post('/capabilities', manifestBody, async (req, res) => {
    const parsed = readManifest(req)
    const result = await validateManifest(parsed.manifest, catalogue, { mode: 'create' }, parsed.findings)
    const findings = withLines(result.findings, parsed)
    rejectIfInvalid(result.valid, findings)

    let manifest
    try {
      manifest = await createCapability(parsed.manifest)
    } catch (err) {
      // Another request stored the same id after validation.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new Problem(409, 'Manifest is not valid', 'A capability with this id already exists', [
          { severity: 'error', stage: 'consistency', code: 'DUPLICATE_ID', location: '/id', message: 'A capability with this id already exists' },
        ])
      }
      throw err
    }
    res.status(201).location(`/capabilities/${manifest.id as string}`).json({ manifest, completeness: result.completeness, findings })
  })

  app.post('/capabilities/search', express.json({ limit: '1mb' }), async (req, res) => {
    const start = Date.now()
    try {
      const { embedding, model, limit } = searchRequest(req)
      const results = await searchByEmbedding(embedding, model, limit)
      log('search', req, { model, limit, results: results.length, durationMs: Date.now() - start, status: 'ok' })
      res.json({ results })
    } catch (error) {
      log('search', req, { durationMs: Date.now() - start, status: 'failed', error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  })

  app.get('/capabilities/:namespace/:name', async (req, res) => {
    const start = Date.now()
    const id = pathId(req)
    const manifest = await getCapability(id)
    log('read', req, { id, durationMs: Date.now() - start, status: manifest ? 'ok' : 'not_found' })
    if (!manifest) throw notFound(id)
    res.json({ manifest, completeness: completeness(manifest) })
  })

  // Replaces the whole record. There is no DELETE: ids are never removed or
  // reused (4.2); retire a capability with lifecycleStatus instead.
  app.put('/capabilities/:namespace/:name', manifestBody, async (req, res) => {
    const id = pathId(req)
    const previous = await getCapability(id)
    if (!previous) throw notFound(id)
    const parsed = readManifest(req)
    const result = await validateManifest(parsed.manifest, catalogue, { mode: 'update', previous, pathId: id }, parsed.findings)
    const findings = withLines(result.findings, parsed)
    rejectIfInvalid(result.valid, findings)
    const manifest = await replaceCapability(parsed.manifest)
    res.json({ manifest, completeness: result.completeness, findings })
  })

  // Re-validates a stored record against the current catalogue.
  app.get('/capabilities/:namespace/:name/validation', async (req, res) => {
    const id = pathId(req)
    const manifest = await getCapability(id)
    if (!manifest) throw notFound(id)
    const result = await validateManifest(manifest, catalogue, { mode: 'check' })
    res.json({ id, valid: result.valid, completeness: result.completeness, findings: result.findings })
  })

  app.get('/categories', async (_req, res) => {
    const categories = await listCategories()
    res.json({
      note: '[Proposal] Not yet agreed between Mission 2 and Mission 4 (standard 2.2)',
      data: categories.map((c) => ({
        code: c.code,
        covers: c.covers,
        subcategories: c.subcategory.map((s) => `${c.code}.${s.code}`),
      })),
    })
  })

  app.use((req) => {
    throw new Problem(404, 'Not found', `No route for ${req.method} ${req.path}`)
  })

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    let problem: Problem
    if (err instanceof Problem) problem = err
    else if ((err as { type?: string }).type === 'entity.too.large') problem = new Problem(413, 'Payload too large', 'Request bodies can be at most 1 MB')
    else if ((err as { type?: string }).type === 'entity.parse.failed') problem = badRequest('The body is not valid JSON')
    else {
      console.error(err)
      problem = new Problem(500, 'Internal server error')
    }
    res.status(problem.status).type('application/problem+json').json({
      type: 'about:blank',
      title: problem.title,
      status: problem.status,
      ...(problem.detail && { detail: problem.detail }),
      ...(problem.findings && { findings: problem.findings }),
    })
  })

  return app
}
