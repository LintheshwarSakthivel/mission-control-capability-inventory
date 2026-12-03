// Validator rules from the Mission 4 standard, against an in-memory catalogue.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { linkId, type Catalogue } from '../src/manifest/consistency.js'
import { completeness } from '../src/manifest/completeness.js'
import { parseManifest } from '../src/manifest/parse.js'
import type { Manifest } from '../src/manifest/types.js'
import { validateManifest, type ValidationOptions } from '../src/manifest/validate.js'

const CATEGORIES = new Map([
  ['software_engineering', new Set(['code_review', 'testing', 'other'])],
  ['web_browser', new Set(['browser_automation', 'web_testing', 'other'])],
  ['infrastructure_operations', new Set(['incident_response', 'other'])],
])

function fakeCatalogue(records: Manifest[] = []): Catalogue {
  const byId = new Map(records.map((r) => [r.id as string, r]))
  const pubs = (r: Manifest) => (Array.isArray(r.publications) ? r.publications : []) as { kind: string; locator: string }[]
  const components = (r: Manifest) => (Array.isArray(r.components) ? r.components.map(linkId) : [])
  return {
    exists: async (id) => byId.has(id),
    linked: async (ids) => ids.filter((id) => byId.has(id)).map((id) => {
      const r = byId.get(id)!
      return { id, lifecycleStatus: (r.lifecycleStatus as string) ?? null, parentId: linkId(r.parent), componentIds: components(r) as string[] }
    }),
    sameSource: async (url, path, exclude) => records
      .filter((r) => r.id !== exclude && (r.source as Manifest).url === url && (r.source as Manifest).path === path)
      .map((r) => r.id as string),
    samePublications: async (list, exclude) => records.filter((r) => r.id !== exclude).flatMap((r) =>
      pubs(r).filter((p) => list.some((q) => q.kind === p.kind && q.locator === p.locator)).map((p) => ({ id: r.id as string, ...p }))),
    listingAsComponent: async (id) => records.filter((r) => r.id !== id && components(r).includes(id)).map((r) => r.id as string),
    claimingAsParent: async (id) => records.filter((r) => r.id !== id && linkId(r.parent) === id).map((r) => r.id as string),
    categories: async () => CATEGORIES,
  }
}

const example = (name: string) => readFileSync(new URL(`../examples/${name}.capability.yaml`, import.meta.url), 'utf8')
const parsedExample = (name: string) => parseManifest(example(name)).manifest!

async function check(text: string, options: ValidationOptions = { mode: 'create' }, catalogue = fakeCatalogue()) {
  const parsed = parseManifest(text)
  if (!parsed.manifest) return { valid: false, findings: parsed.findings, completeness: undefined }
  return validateManifest(parsed.manifest, catalogue, options, parsed.findings)
}

const validate = (m: Manifest, options: ValidationOptions = { mode: 'create' }, catalogue = fakeCatalogue()) =>
  validateManifest(m, catalogue, options)

const codes = (r: { findings: { code: string; severity: string }[] }, severity?: string) =>
  r.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code)

// A valid record to vary (the SQL Review example from 1.4).
const base = () => structuredClone(parsedExample('sql-review'))

describe('examples from the standard (1.4)', () => {
  for (const [name, level] of [['sql-review', 'adoptable'], ['playwright-mcp', 'assessable'], ['incident-triage-agent', 'discoverable']]) {
    it(`${name} is valid and ${level}`, async () => {
      const r = await check(example(name))
      assert.deepEqual(codes(r, 'error'), [])
      assert.equal(r.completeness?.level, level)
    })
  }
})

describe('readability (stage 1)', () => {
  it('rejects repeated field names, in YAML and JSON', async () => {
    assert.deepEqual(codes(await check('riskTier: high\nriskTier: low\n')), ['DUPLICATE_KEY'])
    assert.deepEqual(codes(await check('{"riskTier": "high", "riskTier": "low"}')), ['DUPLICATE_KEY'])
  })
  it('rejects anything but a single record', async () => {
    assert.deepEqual(codes(await check('- a\n- b\n')), ['NOT_A_MAPPING'])
    assert.deepEqual(codes(await check('id: a/b\n---\nid: c/d\n')), ['NOT_A_MAPPING'])
  })
  it('reports syntax errors with a line', async () => {
    const r = await check('name: [unclosed\n')
    assert.equal(r.findings[0].code, 'YAML_SYNTAX_ERROR')
    assert.ok(r.findings[0].line)
  })
  it('warns about unquoted dates and versions (5.6)', async () => {
    const r = await check(`${example('sql-review')}lastUpdated: 2026-01-05\n`)
    assert.ok(r.valid)
    assert.ok(codes(r, 'warning').includes('YAML_PORTABILITY'))
  })
})

describe('structure (stage 2)', () => {
  it('requires the six mandatory fields', async () => {
    const r = await validate({})
    const missing = r.findings.filter((f) => f.code === 'MISSING_REQUIRED_FIELD').map((f) => f.location)
    assert.deepEqual(missing.sort(), ['/capabilityType', '/id', '/name', '/riskTier', '/schemaVersion', '/source'])
  })
  it('rejects unknown fields and points common names to the right field', async () => {
    const r = await validate({ ...base(), tags: ['sql'] })
    const f = r.findings.find((x) => x.code === 'UNKNOWN_FIELD')
    assert.equal(f?.hint, 'Use keywords')
  })
  it('accepts x- fields without checking them', async () => {
    assert.ok((await validate({ ...base(), 'x-costCenter': 42 })).valid)
  })
  it('checks types, values and formats', async () => {
    assert.ok(codes(await check(example('sql-review').replace('schemaVersion: "0.1"', 'schemaVersion: 0.1'))).includes('INVALID_TYPE'))
    assert.deepEqual(codes(await validate({ ...base(), schemaVersion: '0.9' }), 'error'), ['SCHEMA_VERSION_UNSUPPORTED'])
    assert.deepEqual(codes(await validate({ ...base(), id: 'AI Platform/SQL' }), 'error'), ['INVALID_FORMAT'])
    assert.deepEqual(codes(await validate({ ...base(), capabilityType: 'plugin' }), 'error'), ['INVALID_VALUE'])
    assert.deepEqual(codes(await validate({ ...base(), capabilityVersion: 'v1.3.0' }), 'error'), ['INVALID_FORMAT'])
    assert.deepEqual(codes(await validate({ ...base(), lastUpdated: '2026-02-30' }), 'error'), ['INVALID_FORMAT'])
    assert.deepEqual(codes(await validate({ ...base(), documentation: 'http://example.com' }), 'error'), ['INVALID_FORMAT'])
    assert.deepEqual(codes(await validate({ ...base(), name: 'SQ' }), 'error'), ['CONSTRAINT_VIOLATION'])
  })
  it('rejects null values (3.5)', async () => {
    assert.deepEqual(codes(await validate({ ...base(), description: null }), 'error'), ['INVALID_TYPE'])
  })
  it('checks publication locators by kind (4.4)', async () => {
    const m = { ...base(), publications: [{ kind: 'package', locator: '@playwright/mcp' }, { kind: 'container_image', locator: 'docker.io/mcp/playwright:latest' }] }
    assert.deepEqual(codes(await validate(m), 'error'), ['INVALID_FORMAT', 'INVALID_FORMAT'])
  })
})

describe('conditional rules (3.2)', () => {
  const required = async (m: Manifest) =>
    (await validate(m)).findings.filter((f) => f.code === 'CONDITIONAL_FIELD_REQUIRED').map((f) => f.location)

  it('an mcp_server needs an mcp interface', async () => {
    assert.deepEqual(await required({ ...base(), capabilityType: 'mcp_server' }), ['/interfaces'])
  })
  it('a risk tier needs an assessment reference', async () => {
    assert.deepEqual(await required({ ...base(), riskTier: 'low' }), ['/assessmentReference/id'])
    const governed = await validate({ ...base(), riskTier: 'low', assessmentReference: { id: 'RA-1' } })
    assert.equal(governed.completeness?.level, 'governed')
  })
  it('deprecated and retired need a reason', async () => {
    assert.deepEqual(await required({ ...base(), lifecycleStatus: 'deprecated' }), ['/deprecation/reason'])
  })
  it('the source must be locatable', async () => {
    assert.deepEqual(await required({ ...base(), source: { type: 'registry' } }), ['/source/registry', '/source/identifier'])
    assert.deepEqual(await required({ ...base(), source: { type: 'other' } }), ['/source/description'])
  })
  it('a2a and openapi interfaces need contractRef', async () => {
    assert.deepEqual(await required({ ...base(), interfaces: [{ type: 'openapi' }] }), ['/interfaces/0/contractRef'])
  })
  it('licenses: SPDX codes, or the terms as text', async () => {
    assert.deepEqual(codes(await validate({ ...base(), license: { expression: 'Proprietary' } }), 'error'), ['INVALID_VALUE'])
    assert.deepEqual(await required({ ...base(), license: { url: 'https://example.com/terms' } }), ['/license/text'])
    assert.ok(codes(await validate({ ...base(), license: { text: 'Internal use only' } })).includes('LICENSE_NEEDS_REVIEW'))
  })
  it('relations, provenance, owner and cost', async () => {
    assert.deepEqual(await required({ ...base(), relations: [{ type: 'fork_of' }] }), ['/relations/0/locator'])
    assert.deepEqual(await required({ ...base(), provenance: [{ method: 'derived' }] }), ['/provenance/0/basis'])
    assert.deepEqual(await required({ ...base(), owner: { contact: 'a@example.com' } }), ['/owner/name'])
    assert.deepEqual(await required({ ...base(), costInformation: { details: 'per seat' } }), ['/costInformation/model'])
  })
})

describe('[Proposal] classification (2.2–2.3)', () => {
  it('reports problems as warnings only', async () => {
    const r = await validate({ ...base(), 'x-classification': { category: 'software_engineering', subcategories: ['web_browser.web_testing', 'software_engineering.nope'] } })
    assert.ok(r.valid)
    assert.deepEqual(codes(r, 'warning'), ['CONDITIONAL_RULE_VIOLATION', 'INVALID_VALUE'])
  })
})

describe('consistency (stage 3)', () => {
  it('rejects a duplicate id on create', async () => {
    assert.ok(codes(await validate(base(), { mode: 'create' }, fakeCatalogue([base()])), 'error').includes('DUPLICATE_ID'))
  })
  it('rejects self-references', async () => {
    assert.deepEqual(codes(await validate({ ...base(), dependencies: [{ id: 'ai-platform/sql-review' }] }), 'error'), ['SELF_REFERENCE'])
  })
  it('flags references to deprecated, retired and missing capabilities', async () => {
    const old = { ...base(), id: 'ai-platform/old', lifecycleStatus: 'deprecated', deprecation: { reason: 'replaced' } }
    const r = await validate({ ...base(), dependencies: [{ id: 'ai-platform/old' }, { id: 'ai-platform/missing' }] }, { mode: 'create' }, fakeCatalogue([old]))
    assert.ok(codes(r, 'warning').includes('REFERENCE_TO_DEPRECATED'))
    assert.ok(codes(r, 'unverified').includes('UNRESOLVED_REFERENCE'))
  })
  it('flags parent and component links that do not match', async () => {
    const pkg = { ...base(), id: 'ai-platform/toolkit', components: [] }
    const r = await validate({ ...base(), parent: 'ai-platform/toolkit' }, { mode: 'create' }, fakeCatalogue([pkg]))
    assert.ok(codes(r, 'warning').includes('PARENT_CHILD_MISMATCH'))
  })
  it('flags duplicate sources, future dates and conflicting status signals', async () => {
    const other = { ...base(), id: 'ai-platform/copy' }
    const r = await validate(
      { ...base(), lastUpdated: '2999-01-01', source: { ...(base().source as Manifest), status: 'archived' } },
      { mode: 'create' }, fakeCatalogue([other]))
    assert.deepEqual(codes(r, 'warning').sort(), ['DATE_IN_FUTURE', 'DUPLICATE_SOURCE', 'LIFECYCLE_SIGNALS_CONFLICT'])
  })
})

describe('update rules (5.3)', () => {
  const update = (next: Manifest, previous = base()) => validate(next, { mode: 'update', previous, pathId: previous.id as string })

  it('the id cannot change', async () => {
    assert.ok(codes(await update({ ...base(), id: 'ai-platform/renamed' }), 'error').includes('IDENTITY_CHANGED'))
  })
  it('lifecycle changes follow 4.6', async () => {
    assert.deepEqual(codes(await update({ ...base(), lifecycleStatus: 'experimental' }), 'error'), ['LIFECYCLE_TRANSITION_NOT_ALLOWED'])
    const { lifecycleStatus: _, ...withoutStatus } = base()
    assert.ok(codes(await update(withoutStatus), 'warning').includes('LIFECYCLE_STATUS_REMOVED'))
  })
  it('the version cannot go down', async () => {
    assert.deepEqual(codes(await update({ ...base(), capabilityVersion: '1.2.9' }), 'error'), ['VERSION_DECREASED'])
  })
  it('removing an interface needs a major version; adding one needs a minor version (4.5)', async () => {
    assert.deepEqual(codes(await update({ ...base(), capabilityVersion: '1.4.0', interfaces: [] }), 'error'), ['INSUFFICIENT_VERSION_BUMP'])
    assert.ok((await update({ ...base(), capabilityVersion: '2.0.0', interfaces: [] })).valid)
    const added = { ...base(), interfaces: [...(base().interfaces as Manifest[]), { type: 'cli' }] }
    assert.deepEqual(codes(await update({ ...added, capabilityVersion: '1.3.1' }), 'error'), ['INSUFFICIENT_VERSION_BUMP'])
    assert.ok((await update({ ...added, capabilityVersion: '1.4.0' })).valid)
  })
})

describe('completeness (3.4)', () => {
  it('reports what the next level needs', () => {
    assert.deepEqual(completeness(parsedExample('incident-triage-agent')).missingForNextLevel, ['license'])
  })
})
