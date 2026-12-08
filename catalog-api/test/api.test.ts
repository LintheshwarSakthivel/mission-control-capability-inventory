// API contract checks against the local database. Needs `npm run seed` first.
// Records this test writes use the api-test/ namespace and are removed afterwards.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { createApp } from '../src/app.js'
import { prisma } from '../src/db.js'
import { parseManifest } from '../src/manifest/parse.js'
import { EMBEDDING_DIMENSIONS, saveEmbedding } from '../src/repository.js'

let server: Server
let base: string

const cleanUp = () => prisma.capability.deleteMany({ where: { id: { startsWith: 'api-test/' } } })

before(async () => {
  await cleanUp()
  server = createApp().listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  await cleanUp()
  await prisma.$disconnect()
})

async function call(method: string, path: string, body?: string, type = 'application/yaml') {
  const res = await fetch(base + path, { method, body, headers: body === undefined ? {} : { 'content-type': type } })
  return { status: res.status, headers: res.headers, body: await res.json() }
}

const example = (name: string) => readFileSync(new URL(`../examples/${name}.capability.yaml`, import.meta.url), 'utf8')

const SKILL = `schemaVersion: "0.1"
id: api-test/echo-skill
name: Echo Skill
capabilityType: skill
capabilityVersion: "1.0.0"
description: Repeats its input back; used to test the catalogue API.
source:
  type: repository
  url: https://github.com/example-org/echo-skill
riskTier: unassessed
lifecycleStatus: active
interfaces:
  - type: agent_skill
`

describe('stored examples (1.4)', () => {
  for (const name of ['sql-review', 'playwright-mcp', 'incident-triage-agent']) {
    it(`${name} reads back exactly as written`, async () => {
      const expected = parseManifest(example(name)).manifest!
      const res = await call('GET', `/capabilities/${expected.id as string}`)
      assert.equal(res.status, 200)
      assert.deepEqual(res.body.manifest, expected)
      assert.ok(res.body.completeness.level)
    })
  }
})

describe('GET /capabilities', () => {
  it('lists records with their completeness, ordered by id', async () => {
    const res = await call('GET', '/capabilities')
    assert.equal(res.status, 200)
    const ids = res.body.data.map((r: { manifest: { id: string } }) => r.manifest.id)
    assert.deepEqual(ids, [...ids].sort())
    assert.ok(ids.includes('microsoft/playwright-mcp'))
    assert.ok(res.body.data.every((r: { completeness: { level: string } }) => r.completeness.level))
  })
  // Holds with or without the test-data records loaded.
  it('filters by the fields in 2.4', async () => {
    type Listed = { id: string; interfaces?: { type?: string }[]; runtime?: { kind?: string }[]; owner?: { affiliation?: string }; 'x-classification'?: { category?: string } }
    const manifests = async (path: string): Promise<Listed[]> =>
      (await call('GET', path)).body.data.map((r: { manifest: Listed }) => r.manifest)

    const byInterface = await manifests('/capabilities?interfaceType=a2a')
    assert.ok(byInterface.some((m) => m.id === 'ai-platform/incident-triage-agent'))
    assert.ok(byInterface.every((m) => m.interfaces?.some((i) => i.type === 'a2a')))

    const byRuntime = await manifests('/capabilities?runtimeKind=container&affiliation=external')
    assert.ok(byRuntime.some((m) => m.id === 'microsoft/playwright-mcp'))
    assert.ok(byRuntime.every((m) => m.owner?.affiliation === 'external' && m.runtime?.some((r) => r.kind === 'container')))

    const byCategory = await manifests('/capabilities?category=software_engineering')
    assert.ok(byCategory.some((m) => m.id === 'ai-platform/sql-review'))
    assert.ok(byCategory.every((m) => m['x-classification']?.category === 'software_engineering'))
  })
  // Holds whatever other records are loaded (e.g. market-data/).
  it('searches by relevance (q)', async () => {
    const ids = async (path: string): Promise<string[]> =>
      (await call('GET', path)).body.data.map((r: { manifest: { id: string } }) => r.manifest.id)
    assert.ok((await ids('/capabilities?q=browser%20testing')).includes('microsoft/playwright-mcp'))
    assert.ok((await ids('/capabilities?q=alerts')).includes('ai-platform/incident-triage-agent'))
    assert.equal((await ids('/capabilities?q=microsoft'))[0], 'microsoft/playwright-mcp')
    const agents = await call('GET', '/capabilities?q=sql&capabilityType=agent')
    assert.ok(agents.body.data.every((r: { manifest: { capabilityType: string } }) => r.manifest.capabilityType === 'agent'))
    const paged = await call('GET', '/capabilities?q=sql&limit=1')
    assert.equal(paged.body.page.limit, 1)
    assert.equal((await call('GET', `/capabilities?q=${'x'.repeat(201)}`)).status, 400)
  })
  it('rejects unknown parameters and values', async () => {
    assert.equal((await call('GET', '/capabilities?riskTier=safe')).status, 400)
    assert.equal((await call('GET', '/capabilities?tags=sql')).status, 400)
    assert.equal((await call('GET', '/capabilities?limit=500')).status, 400)
  })
})

// Uses its own capabilities and made-up vectors under a model name of its own, so it
// holds whether or not the embedding fill (`npm run embed`) has been run.
describe('POST /capabilities/search', () => {
  const MODEL = 'api-test/search-model'
  const ACTIVE = [1, 2, 3, 4, 5, 6].map((n) => `api-test/search-${n}`)
  const RETIRED = 'api-test/search-retired'

  // A unit vector `tilt` away from the first axis: its score against QUERY is 1 / sqrt(1 + tilt^2).
  function vector(axis: number, tilt: number) {
    const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
    const length = Math.hypot(1, tilt)
    v[0] = 1 / length
    v[axis] += tilt / length
    return v
  }
  const QUERY = vector(0, 0)
  const vectorOf = (n: number) => vector(n, n * 0.2) // search-1 is the closest to QUERY, search-6 the furthest

  const search = (body: unknown, type = 'application/json') =>
    call('POST', '/capabilities/search', typeof body === 'string' ? body : JSON.stringify(body), type)
  const ids = (res: { body: { results: { id: string }[] } }) => res.body.results.map((r) => r.id)

  before(async () => {
    const manifest = (id: string, extra = '') => SKILL.replace('api-test/echo-skill', id).replace('lifecycleStatus: active\n', extra)
    for (const id of ACTIVE) assert.equal((await call('POST', '/capabilities', manifest(id))).status, 201)
    const retired = manifest(RETIRED, 'lifecycleStatus: retired\ndeprecation:\n  reason: Replaced; used to test search.\n')
    assert.equal((await call('POST', '/capabilities', retired)).status, 201)

    const rows = await prisma.capability.findMany({ where: { id: { in: [...ACTIVE, RETIRED] } }, select: { pk: true, id: true } })
    for (const { pk, id } of rows) {
      // The retired one is an exact match for QUERY, so it would come first if it were not left out.
      const embedding = id === RETIRED ? QUERY : vectorOf(ACTIVE.indexOf(id) + 1)
      await saveEmbedding(pk, MODEL, `api-test-${id}`, embedding)
    }
  })

  it('returns the closest capabilities, best first, as id and score', async () => {
    const res = await search({ embedding: vectorOf(3), model: MODEL })
    assert.equal(res.status, 200)
    assert.equal(res.body.results[0].id, 'api-test/search-3')
    assert.ok(Math.abs(res.body.results[0].score - 1) < 1e-6)
    assert.deepEqual(Object.keys(res.body.results[0]).sort(), ['id', 'score'])
    const scores = res.body.results.map((r: { score: number }) => r.score)
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a))
  })
  it('returns 5 results unless a limit is given', async () => {
    assert.deepEqual(ids(await search({ embedding: QUERY, model: MODEL })), ACTIVE.slice(0, 5))
    assert.deepEqual(ids(await search({ embedding: QUERY, model: MODEL, limit: 2 })), ACTIVE.slice(0, 2))
  })
  it('never returns a retired capability', async () => {
    const res = await search({ embedding: QUERY, model: MODEL, limit: 100 })
    assert.deepEqual(ids(res), ACTIVE)
  })
  it('returns nothing for a model with no stored vectors', async () => {
    const res = await search({ embedding: QUERY, model: 'api-test/no-such-model' })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.results, [])
  })
  it('uses the default model when none is given', async () => {
    const res = await search({ embedding: QUERY })
    assert.equal(res.status, 200)
    assert.ok(ids(res).every((id) => !id.startsWith('api-test/')))
  })
  it('rejects a wrong body, naming the field', async () => {
    const rejected = async (body: unknown, detail: RegExp) => {
      const res = await search(body)
      assert.equal(res.status, 400)
      assert.match(res.headers.get('content-type') ?? '', /application\/problem\+json/)
      assert.match(res.body.detail, detail)
    }
    await rejected({}, /embedding is required/)
    await rejected({ embedding: 'none' }, /embedding must be an array/)
    await rejected({ embedding: QUERY.slice(1) }, /embedding must hold 1024 numbers, got 1023/)
    await rejected({ embedding: QUERY.with(7, null as unknown as number) }, /embedding\[7\] is not a finite number/)
    await rejected(`{"embedding":[1e999,${QUERY.slice(1).join(',')}]}`, /embedding\[0\] is not a finite number/)
    await rejected({ embedding: QUERY, limit: 0 }, /limit must be an integer from 1 to 100/)
    await rejected({ embedding: QUERY, limit: 101 }, /limit must be an integer/)
    await rejected({ embedding: QUERY, limit: 2.5 }, /limit must be an integer/)
    await rejected({ embedding: QUERY, model: '' }, /model must be a non-empty string/)
    await rejected({ embedding: QUERY, threshold: 0.5 }, /Unknown field\(s\): threshold/)
    await rejected([QUERY], /must be a JSON object/)
    await rejected('{"embedding": [', /not valid JSON/)
  })
  it('accepts JSON only', async () => {
    assert.equal((await search('embedding: []', 'application/yaml')).status, 415)
  })
  it('answers 15 searches at once', async () => {
    const all = await Promise.all(Array.from({ length: 15 }, (_, i) => search({ embedding: vectorOf((i % 6) + 1), model: MODEL })))
    all.forEach((res, i) => {
      assert.equal(res.status, 200)
      assert.equal(res.body.results[0].id, ACTIVE[i % 6])
    })
  })
})

describe('POST /capabilities', () => {
  it('stores a valid manifest and returns its findings', async () => {
    const res = await call('POST', '/capabilities', SKILL)
    assert.equal(res.status, 201)
    assert.equal(res.headers.get('location'), '/capabilities/api-test/echo-skill')
    assert.equal(res.body.manifest.id, 'api-test/echo-skill')
    assert.equal(res.body.completeness.level, 'discoverable')
    assert.ok(res.body.findings.some((f: { code: string }) => f.code === 'RISK_UNASSESSED'))
  })
  it('accepts JSON', async () => {
    const json = JSON.stringify({ ...parseManifest(SKILL).manifest, id: 'api-test/echo-json' })
    assert.equal((await call('POST', '/capabilities', json, 'application/json')).status, 201)
  })
  it('rejects a duplicate id with 409', async () => {
    const res = await call('POST', '/capabilities', SKILL)
    assert.equal(res.status, 409)
    assert.ok(res.body.findings.some((f: { code: string }) => f.code === 'DUPLICATE_ID'))
  })
  it('rejects an invalid manifest with 422 and points at the line', async () => {
    const res = await call('POST', '/capabilities', SKILL.replace('api-test/echo-skill', 'api-test/broken').replace('riskTier: unassessed', 'riskTier: low'))
    assert.equal(res.status, 422)
    assert.match(res.headers.get('content-type') ?? '', /^application\/problem\+json/)
    const finding = res.body.findings.find((f: { code: string }) => f.code === 'CONDITIONAL_FIELD_REQUIRED')
    assert.equal(finding.location, '/assessmentReference/id')
    assert.equal((await call('GET', '/capabilities/api-test/broken')).status, 404)
  })
  it('reports unreadable YAML', async () => {
    const res = await call('POST', '/capabilities', 'id: a\nid: b\n')
    assert.equal(res.status, 422)
    assert.equal(res.body.findings[0].code, 'DUPLICATE_KEY')
    assert.equal(res.body.findings[0].line, 2)
  })
  it('rejects other media types with 415', async () => {
    assert.equal((await call('POST', '/capabilities', SKILL, 'text/plain')).status, 415)
  })
})

describe('PUT /capabilities/{namespace}/{name}', () => {
  it('replaces a record when the update rules are met', async () => {
    const next = SKILL.replace('"1.0.0"', '"1.1.0"') + '  - type: cli\n'
    const res = await call('PUT', '/capabilities/api-test/echo-skill', next)
    assert.equal(res.status, 200)
    assert.equal(res.body.manifest.capabilityVersion, '1.1.0')
    assert.equal(res.body.manifest.interfaces.length, 2)
  })
  it('applies the update rules (5.3)', async () => {
    const lowered = await call('PUT', '/capabilities/api-test/echo-skill', SKILL.replace('"1.0.0"', '"0.9.0"'))
    assert.equal(lowered.status, 422)
    assert.ok(lowered.body.findings.some((f: { code: string }) => f.code === 'VERSION_DECREASED'))
    const renamed = await call('PUT', '/capabilities/api-test/echo-skill', SKILL.replace('api-test/echo-skill', 'api-test/other'))
    assert.ok(renamed.body.findings.some((f: { code: string }) => f.code === 'IDENTITY_CHANGED'))
  })
  it('returns 404 for an unknown id', async () => {
    assert.equal((await call('PUT', '/capabilities/api-test/missing', SKILL)).status, 404)
  })
})

describe('other routes', () => {
  it('reports health', async () => {
    const res = await call('GET', '/health')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { status: 'ok', database: 'ok' })
  })
  it('validates a stored record', async () => {
    const res = await call('GET', '/capabilities/microsoft/playwright-mcp/validation')
    assert.equal(res.body.valid, true)
    assert.equal(res.body.completeness.level, 'assessable')
    assert.ok(res.body.findings.some((f: { code: string }) => f.code === 'PUBLICATION_VERSIONS_DIFFER'))
  })
  it('lists the proposed categories', async () => {
    const res = await call('GET', '/categories')
    assert.equal(res.body.data.length, 12)
    assert.match(res.body.note, /Proposal/)
  })
  it('logs a search and a read with the caller\'s X-Run-Id', async (t) => {
    const lines: Record<string, unknown>[] = []
    t.mock.method(console, 'log', (line: string) => { lines.push(JSON.parse(line)) })
    const headers = { 'X-Run-Id': 'mcp-apitest1' }
    await fetch(`${base}/capabilities/microsoft/playwright-mcp`, { headers })
    await fetch(`${base}/capabilities/api-test/missing`, { headers })
    await fetch(`${base}/capabilities/microsoft/playwright-mcp`)
    await fetch(`${base}/capabilities/search`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' })
    const seen = lines.map(({ event, runId, id, status }) => ({ event, runId, id, status }))
    assert.deepEqual(seen, [
      { event: 'read', runId: 'mcp-apitest1', id: 'microsoft/playwright-mcp', status: 'ok' },
      { event: 'read', runId: 'mcp-apitest1', id: 'api-test/missing', status: 'not_found' },
      { event: 'read', runId: null, id: 'microsoft/playwright-mcp', status: 'ok' },
      { event: 'search', runId: 'mcp-apitest1', id: undefined, status: 'failed' },
    ])
    assert.ok(lines.every((line) => typeof line.durationMs === 'number' && line.service === 'catalog-api'))
  })
  it('has no DELETE (ids are never reused, 4.2)', async () => {
    assert.equal((await call('DELETE', '/capabilities/api-test/echo-skill')).status, 404)
  })
})
