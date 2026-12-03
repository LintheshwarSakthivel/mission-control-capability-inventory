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
  it('has no DELETE (ids are never reused, 4.2)', async () => {
    assert.equal((await call('DELETE', '/capabilities/api-test/echo-skill')).status, 404)
  })
})
