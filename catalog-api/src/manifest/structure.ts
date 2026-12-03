// Stage 2 (structure, 5.1): mandatory fields, data types, allowed values,
// formats, the case-dependent rules (3.2) and unknown field names.
import spdxParse from 'spdx-expression-parse'
import { ID_PATTERN, isObject, pointer, SUPPORTED_SCHEMA_VERSIONS, type Finding, type Manifest } from './types.js'

// Fixed lists (1.2, 2.4, 3.3, 4.4–4.6)
export const CAPABILITY_TYPES = ['skill', 'mcp_server', 'agent']
export const SOURCE_TYPES = ['repository', 'registry', 'provider', 'other']
export const PUBLICATION_KINDS = ['package', 'container_image', 'registry_entry', 'marketplace_entry', 'hosted_endpoint', 'repository', 'other']
export const VERSION_SCHEMES = ['semver', 'pep440', 'calver', 'commit', 'tag', 'floating', 'unversioned', 'other']
export const AFFILIATIONS = ['internal', 'external']
export const LICENSE_SCOPES = ['capability', 'repository']
export const COST_MODELS = ['free', 'included', 'subscription', 'usage_based', 'chargeback', 'other']
export const LIFECYCLE_STATUSES = ['experimental', 'active', 'deprecated', 'retired']
export const MATURITY_LEVELS = ['prototype', 'pilot', 'production'] // [Proposal] 3.6
export const RISK_TIERS = ['unassessed', 'low', 'medium', 'high'] // placeholder names (2.4)
export const INTERFACE_TYPES = ['mcp', 'a2a', 'openapi', 'agent_skill', 'cli', 'library', 'ui', 'other']
export const RUNTIME_KINDS = ['local_process', 'container', 'hosted_service', 'agent_host', 'ci_runner', 'other']
export const PROVENANCE_METHODS = ['native', 'linked', 'derived', 'owner', 'curated']

type Format = 'id' | 'https' | 'date' | 'semver' | 'contact' | 'platform' | 'schemaVersion' | 'locator'
type Spec =
  | { type: 'string'; enum?: string[]; format?: Format; minLength?: number; maxLength?: number; trimmed?: boolean }
  | { type: 'boolean' }
  | { type: 'array'; items: Spec; minItems?: number; maxItems?: number }
  | { type: 'object'; fields: Record<string, Spec>; required?: string[]; open?: boolean }
  | { type: 'any' }

const text: Spec = { type: 'string' }
const https: Spec = { type: 'string', format: 'https' }
const date: Spec = { type: 'string', format: 'date' }
const idLink: Spec = { type: 'string', format: 'id' }
const oneOf = (values: string[]): Spec => ({ type: 'string', enum: values })
const textList = (minItems?: number, maxItems?: number): Spec => ({ type: 'array', items: text, minItems, maxItems })

// Field groups (1.1) with the constraints from 3.1, 3.3 and 5.5. Objects marked
// `open` are only partly described by the standard: they are stored as given
// and only the named parts are checked.
const MANIFEST: Spec = {
  type: 'object',
  required: ['schemaVersion', 'id', 'name', 'capabilityType', 'source', 'riskTier'],
  fields: {
    schemaVersion: { type: 'string', format: 'schemaVersion' },
    id: idLink,
    name: { type: 'string', minLength: 3, maxLength: 80, trimmed: true },
    capabilityType: oneOf(CAPABILITY_TYPES),
    capabilityVersion: { type: 'string', format: 'semver' },
    description: { type: 'string', minLength: 20, maxLength: 1024 },
    supportedUseCases: {
      type: 'array', minItems: 1, maxItems: 20,
      items: { type: 'object', required: ['title'], fields: { title: text, description: text } },
    },
    intendedAudience: textList(1, 10),
    keywords: textList(1, 30),
    documentation: https,
    limitations: textList(),
    source: {
      type: 'object',
      required: ['type'],
      fields: {
        type: oneOf(SOURCE_TYPES), url: https, path: text, repositoryId: text, status: text,
        updatedAt: date, registry: text, identifier: text, description: text,
      },
    },
    publications: {
      type: 'array',
      items: {
        type: 'object',
        required: ['kind', 'locator'],
        fields: {
          kind: oneOf(PUBLICATION_KINDS), locator: { type: 'string', format: 'locator' }, nativeName: text,
          nativeVersion: text, versionScheme: oneOf(VERSION_SCHEMES), status: text, statusMessage: text,
          updatedAt: date, verifiedBy: text,
        },
      },
    },
    owner: { type: 'object', fields: { name: text, contact: { type: 'string', format: 'contact' }, affiliation: oneOf(AFFILIATIONS) } },
    license: { type: 'object', fields: { expression: text, text, url: https, scope: oneOf(LICENSE_SCOPES) } },
    costInformation: { type: 'object', fields: { model: oneOf(COST_MODELS), details: text, url: https } },
    lifecycleStatus: oneOf(LIFECYCLE_STATUSES),
    deprecation: { type: 'object', fields: { reason: text, replacedBy: idLink, sunsetDate: date } },
    maturity: oneOf(MATURITY_LEVELS),
    lastUpdated: date,
    riskTier: oneOf(RISK_TIERS),
    assessmentReference: { type: 'object', open: true, fields: { id: text } },
    interfaces: {
      type: 'array',
      items: {
        type: 'object',
        fields: {
          type: oneOf(INTERFACE_TYPES), transport: text, specVersion: text, contractRef: https,
          description: text, inputs: { type: 'any' }, outputs: { type: 'any' },
        },
      },
    },
    runtime: { type: 'array', items: { type: 'object', fields: { kind: oneOf(RUNTIME_KINDS), detail: text } } },
    setup: {
      type: 'array',
      items: { type: 'object', fields: { name: text, description: text, secret: { type: 'boolean' }, required: { type: 'boolean' } } },
    },
    platformCompatibility: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', format: 'platform' } },
    dependencies: { type: 'array', items: { type: 'object', required: ['id'], fields: { id: idLink } } },
    components: { type: 'array', items: { type: 'any' } },
    parent: { type: 'any' },
    embeddedComponents: { type: 'array', items: { type: 'any' } },
    relations: { type: 'array', items: { type: 'object', open: true, fields: { id: idLink, locator: text } } },
    provenance: { type: 'array', items: { type: 'object', open: true, fields: { method: oneOf(PROVENANCE_METHODS), basis: text } } },
  },
}

// 5.5: common field names from other formats
const RENAMES: Record<string, string> = {
  tags: 'keywords',
  version: 'capabilityVersion',
  homepage: 'documentation',
  author: 'owner',
  repository: 'source',
}

const HTTPS = /^https:\/\/\S+$/
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/
const PLATFORM = /^[a-z0-9]+(-[a-z0-9]+)*$/

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value)
}

// 4.4: how a publication's location is written, by kind
function locatorProblem(kind: unknown, locator: string): string | undefined {
  switch (kind) {
    case 'package': return /^pkg:[a-z0-9.+-]+\/\S+$/.test(locator) ? undefined : 'must be a Package URL, e.g. pkg:npm/%40playwright/mcp'
    case 'container_image': return /^\S+$/.test(locator) && !/:[^/]*$/.test(locator) ? undefined : 'must be an image name without a tag'
    case 'registry_entry': return /^\S+$/.test(locator) ? undefined : 'must be the name used in the registry'
    case 'marketplace_entry': return /^[^@\s]+@[^@\s]+$/.test(locator) ? undefined : 'must be written as name@marketplace'
    case 'hosted_endpoint': case 'repository': case 'other':
      return HTTPS.test(locator) ? undefined : 'must be an https URL'
    default: return undefined
  }
}

type Add = (code: string, location: string, message: string, hint?: string) => void

function checkFormat(value: string, format: Format, location: string, add: Add, parent?: Record<string, unknown>) {
  switch (format) {
    case 'id':
      if (!ID_PATTERN.test(value)) add('INVALID_FORMAT', location, `"${value}" is not an id of the form namespace/name`, 'Use lowercase words joined with hyphens, e.g. ai-platform/sql-review')
      else if (value.length > 128) add('CONSTRAINT_VIOLATION', location, 'An id can be at most 128 characters')
      break
    case 'https':
      if (!HTTPS.test(value)) add('INVALID_FORMAT', location, 'Links must start with https://')
      else if (value.length > 2048) add('CONSTRAINT_VIOLATION', location, 'Links can be at most 2048 characters')
      break
    case 'date':
      if (!isCalendarDate(value)) add('INVALID_FORMAT', location, `"${value}" is not a real calendar date in YYYY-MM-DD form`)
      break
    case 'semver':
      if (!SEMVER.test(value)) add('INVALID_FORMAT', location, `"${value}" is not a Semantic Version`, value.startsWith('v') ? 'Leave out the "v" prefix' : 'Use MAJOR.MINOR.PATCH, e.g. "1.3.0"')
      break
    case 'contact':
      if (!EMAIL.test(value) && !HTTPS.test(value)) add('INVALID_FORMAT', location, 'owner.contact must be an email address or an https link')
      break
    case 'platform':
      if (!PLATFORM.test(value)) add('INVALID_FORMAT', location, `"${value}" must be lowercase words joined with hyphens, e.g. vs-code`)
      break
    case 'schemaVersion':
      if (!/^\d+\.\d+$/.test(value)) add('INVALID_FORMAT', location, 'schemaVersion must be "MAJOR.MINOR", e.g. "0.1"')
      else if (!SUPPORTED_SCHEMA_VERSIONS.includes(value)) {
        add('SCHEMA_VERSION_UNSUPPORTED', location, `Version ${value} of the standard is not supported`, `Supported: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')}`)
      }
      break
    case 'locator': {
      const problem = locatorProblem(parent?.kind, value)
      if (problem) add('INVALID_FORMAT', location, `locator ${problem}`)
      break
    }
  }
}

function checkValue(value: unknown, spec: Spec, location: string, add: Add, parent?: Record<string, unknown>) {
  if (value === null || spec.type === 'any') return // nulls are reported by checkNulls
  switch (spec.type) {
    case 'string':
      if (typeof value !== 'string') return add('INVALID_TYPE', location, 'Must be text')
      if (spec.enum && !spec.enum.includes(value)) return add('INVALID_VALUE', location, `"${value}" is not allowed`, `Use one of: ${spec.enum.join(', ')}`)
      if (spec.minLength !== undefined && value.length < spec.minLength) add('CONSTRAINT_VIOLATION', location, `Must be at least ${spec.minLength} characters`)
      if (spec.maxLength !== undefined && value.length > spec.maxLength) add('CONSTRAINT_VIOLATION', location, `Must be at most ${spec.maxLength} characters`)
      if (spec.trimmed && value !== value.trim()) add('CONSTRAINT_VIOLATION', location, 'Must not start or end with spaces')
      if (spec.format) checkFormat(value, spec.format, location, add, parent)
      return
    case 'boolean':
      if (typeof value !== 'boolean') add('INVALID_TYPE', location, 'Must be true or false')
      return
    case 'array':
      if (!Array.isArray(value)) return add('INVALID_TYPE', location, 'Must be a list')
      if (spec.minItems !== undefined && value.length < spec.minItems) add('CONSTRAINT_VIOLATION', location, `Must have at least ${spec.minItems} item(s)`)
      if (spec.maxItems !== undefined && value.length > spec.maxItems) add('CONSTRAINT_VIOLATION', location, `Must have at most ${spec.maxItems} items`)
      value.forEach((item, i) => checkValue(item, spec.items, pointer(location, i), add))
      return
    case 'object': {
      if (!isObject(value)) return add('INVALID_TYPE', location, 'Must be a mapping of field names to values')
      for (const key of spec.required ?? []) {
        if (value[key] === undefined) add('MISSING_REQUIRED_FIELD', pointer(location, key), `${key} is required`)
      }
      for (const [key, child] of Object.entries(value)) {
        const childSpec = spec.fields[key]
        if (childSpec) checkValue(child, childSpec, pointer(location, key), add, value)
        else if (location === '' && key.startsWith('x-')) continue // extensions: accepted, not checked
        else if (!spec.open) {
          const rename = location === '' ? RENAMES[key] : undefined
          add('UNKNOWN_FIELD', pointer(location, key), `Unknown field "${key}"`, rename ? `Use ${rename}` : 'Check the spelling, or prefix organization-specific fields with x-')
        }
      }
    }
  }
}

// 3.5: null / empty values are not allowed anywhere
function checkNulls(value: unknown, location: string, add: Add) {
  if (value === null) return add('INVALID_TYPE', location, 'null is not allowed', 'Leave the field out if the value is unknown')
  if (Array.isArray(value)) value.forEach((v, i) => checkNulls(v, pointer(location, i), add))
  else if (isObject(value)) for (const [k, v] of Object.entries(value)) checkNulls(v, pointer(location, k), add)
}

// 3.2: metadata that becomes mandatory in certain cases
function checkConditional(m: Manifest, add: Add) {
  const required = (location: string, message: string) => add('CONDITIONAL_FIELD_REQUIRED', location, message)

  if (typeof m.riskTier === 'string' && m.riskTier !== 'unassessed'
      && !(isObject(m.assessmentReference) && m.assessmentReference.id !== undefined)) {
    required('/assessmentReference/id', `riskTier is ${m.riskTier}, so assessmentReference.id is required`)
  }
  if ((m.lifecycleStatus === 'deprecated' || m.lifecycleStatus === 'retired')
      && !(isObject(m.deprecation) && m.deprecation.reason !== undefined)) {
    required('/deprecation/reason', `lifecycleStatus is ${m.lifecycleStatus}, so deprecation.reason is required`)
  }
  if (m.capabilityType === 'mcp_server'
      && !(Array.isArray(m.interfaces) && m.interfaces.some((i) => isObject(i) && i.type === 'mcp'))) {
    required('/interfaces', 'An mcp_server must have an interfaces entry with type: mcp')
  }
  if (isObject(m.source)) {
    const s = m.source
    if ((s.type === 'repository' || s.type === 'provider') && s.url === undefined) required('/source/url', `source.type is ${s.type}, so source.url is required`)
    if (s.type === 'registry') {
      if (s.registry === undefined) required('/source/registry', 'source.type is registry, so source.registry is required')
      if (s.identifier === undefined) required('/source/identifier', 'source.type is registry, so source.identifier is required')
    }
    if (s.type === 'other' && s.description === undefined) required('/source/description', 'source.type is other, so source.description is required')
  }
  if (Array.isArray(m.interfaces)) {
    m.interfaces.forEach((i, n) => {
      if (isObject(i) && (i.type === 'a2a' || i.type === 'openapi') && i.contractRef === undefined) {
        required(`/interfaces/${n}/contractRef`, `An ${i.type} interface needs contractRef`)
      }
    })
  }
  if (isObject(m.license)) {
    const { expression } = m.license
    if (typeof expression === 'string') {
      try {
        spdxParse(expression)
      } catch {
        add('INVALID_VALUE', '/license/expression', `"${expression}" is not an SPDX license expression`, 'Use an SPDX code such as MIT, or give the terms in license.text')
      }
    } else if (m.license.text === undefined) {
      required('/license/text', 'The license has no standard license code, so license.text is required')
    }
  }
  if (Array.isArray(m.relations)) {
    m.relations.forEach((r, n) => {
      if (isObject(r) && r.id === undefined && r.locator === undefined) required(`/relations/${n}/locator`, 'A relation without an id needs a locator')
    })
  }
  if (Array.isArray(m.provenance)) {
    m.provenance.forEach((p, n) => {
      if (isObject(p) && p.method === 'derived' && p.basis === undefined) required(`/provenance/${n}/basis`, 'A derived value needs a basis')
    })
  }
  if (isObject(m.owner) && m.owner.name === undefined) required('/owner/name', 'owner is given, so owner.name is required')
  if (isObject(m.costInformation) && m.costInformation.model === undefined) required('/costInformation/model', 'costInformation is given, so costInformation.model is required')
}

// [Proposal] 2.2–2.3. x- fields are not checked by the standard, so problems
// with the proposed classification are reported as warnings only.
function checkClassification(m: Manifest, categories: Map<string, Set<string>>, findings: Finding[]) {
  const c = m['x-classification']
  if (c === undefined) return
  const warn = (code: string, location: string, message: string) =>
    findings.push({ severity: 'warning', stage: 'structure', code, location, message: `[Proposal] ${message}` })

  if (!isObject(c)) return warn('INVALID_TYPE', '/x-classification', 'x-classification must be a mapping')
  const category = c.category
  if (category !== undefined && (typeof category !== 'string' || !categories.has(category))) {
    warn('INVALID_VALUE', '/x-classification/category', `"${String(category)}" is not in the proposed category list`)
  }
  const subcategories = c.subcategories
  if (subcategories === undefined) return
  if (!Array.isArray(subcategories)) return warn('INVALID_TYPE', '/x-classification/subcategories', 'subcategories must be a list')
  if (subcategories.length > 5) warn('CONSTRAINT_VIOLATION', '/x-classification/subcategories', 'At most 5 subcategories')
  subcategories.forEach((s, i) => {
    const location = `/x-classification/subcategories/${i}`
    const [cat, sub] = typeof s === 'string' ? s.split('.') : []
    if (typeof category === 'string' && cat !== category) warn('CONDITIONAL_RULE_VIOLATION', location, `"${String(s)}" must be from the main category ${category}`)
    else if (!cat || !sub || !categories.get(cat)?.has(sub)) warn('INVALID_VALUE', location, `"${String(s)}" is not a proposed subcategory`)
  })
}

export function checkStructure(m: Manifest, categories: Map<string, Set<string>>): Finding[] {
  const findings: Finding[] = []
  const add: Add = (code, location, message, hint) =>
    findings.push({ severity: 'error', stage: 'structure', code, location, message, ...(hint && { hint }) })
  checkNulls(m, '', add)
  checkValue(m, MANIFEST, '', add)
  checkConditional(m, add)
  checkClassification(m, categories, findings)
  return findings
}
