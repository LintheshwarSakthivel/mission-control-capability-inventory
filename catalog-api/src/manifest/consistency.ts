// Stage 3 (consistency, 5.1): checks that need the rest of the catalogue.
import { isObject, type Finding, type Manifest, type Severity } from './types.js'

// What the consistency checks need to know about stored records.
export interface Catalogue {
  exists(id: string): Promise<boolean>
  linked(ids: string[]): Promise<{ id: string; lifecycleStatus: string | null; parentId?: string; componentIds: string[] }[]>
  sameSource(url: string, path: string | undefined, excludeId: string): Promise<string[]>
  samePublications(publications: { kind: string; locator: string }[], excludeId: string): Promise<{ id: string; kind: string; locator: string }[]>
  listingAsComponent(id: string): Promise<string[]>
  claimingAsParent(id: string): Promise<string[]>
  categories(): Promise<Map<string, Set<string>>>
}

// components and parent are "id links" (3.3); the standard doesn't say whether
// they are written as plain ids or as { id } objects, so both are read.
export function linkId(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (isObject(value) && typeof value.id === 'string') return value.id
  return undefined
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const field = (value: unknown, key: string) => (isObject(value) ? value[key] : undefined)
// Source-reported statuses that mean the capability is going away (4.6 examples).
const ENDING = /archived|deprecated|retired/i

export async function checkConsistency(m: Manifest, catalogue: Catalogue, isNew: boolean, today: string): Promise<Finding[]> {
  const findings: Finding[] = []
  const add = (severity: Severity, code: string, location: string, message: string, extra: Partial<Finding> = {}) =>
    findings.push({ severity, stage: 'consistency', code, location, message, ...extra })
  const id = m.id as string

  if (isNew && await catalogue.exists(id)) {
    add('error', 'DUPLICATE_ID', '/id', `A capability with id ${id} already exists`, { relatedIds: [id] })
  }

  // Links to other capabilities always use ids (4.2 rule 6).
  const links: { location: string; id: string }[] = []
  list(m.dependencies).forEach((d, i) => {
    const target = field(d, 'id')
    if (typeof target === 'string') links.push({ location: `/dependencies/${i}/id`, id: target })
  })
  const componentIds: string[] = []
  list(m.components).forEach((c, i) => {
    const target = linkId(c)
    if (target) {
      componentIds.push(target)
      links.push({ location: `/components/${i}`, id: target })
    }
  })
  const parentId = linkId(m.parent)
  if (parentId) links.push({ location: '/parent', id: parentId })
  const replacedBy = field(m.deprecation, 'replacedBy')
  if (typeof replacedBy === 'string') links.push({ location: '/deprecation/replacedBy', id: replacedBy })
  list(m.relations).forEach((r, i) => {
    const target = field(r, 'id')
    if (typeof target === 'string') links.push({ location: `/relations/${i}/id`, id: target })
  })

  for (const link of links.filter((l) => l.id === id)) {
    add('error', 'SELF_REFERENCE', link.location, 'A capability cannot refer to itself')
  }
  const others = links.filter((l) => l.id !== id)
  const found = new Map((await catalogue.linked([...new Set(others.map((l) => l.id))])).map((r) => [r.id, r]))
  for (const link of others) {
    const target = found.get(link.id)
    if (!target) add('unverified', 'UNRESOLVED_REFERENCE', link.location, `${link.id} is not in the catalogue`, { relatedIds: [link.id] })
    else if (target.lifecycleStatus === 'retired') add('warning', 'REFERENCE_TO_RETIRED', link.location, `${link.id} is retired`, { relatedIds: [link.id] })
    else if (target.lifecycleStatus === 'deprecated') add('warning', 'REFERENCE_TO_DEPRECATED', link.location, `${link.id} is deprecated`, { relatedIds: [link.id] })
  }

  // Parent and component links must point to each other (1.3).
  componentIds.forEach((componentId, i) => {
    const component = found.get(componentId)
    if (component && component.parentId !== id) {
      add('warning', 'PARENT_CHILD_MISMATCH', `/components/${i}`, `${componentId} does not name ${id} as its parent`, { relatedIds: [componentId] })
    }
  })
  const parent = parentId ? found.get(parentId) : undefined
  if (parent && !parent.componentIds.includes(id)) {
    add('warning', 'PARENT_CHILD_MISMATCH', '/parent', `${parentId} does not list ${id} in its components`, { relatedIds: [parentId!] })
  }
  for (const lister of await catalogue.listingAsComponent(id)) {
    if (lister !== parentId) add('warning', 'PARENT_CHILD_MISMATCH', '/parent', `${lister} lists ${id} as a component, but parent is not ${lister}`, { relatedIds: [lister] })
  }
  for (const child of await catalogue.claimingAsParent(id)) {
    if (!componentIds.includes(child)) add('warning', 'PARENT_CHILD_MISMATCH', '/components', `${child} names ${id} as its parent, but is not in components`, { relatedIds: [child] })
  }

  // Duplicates: matched by source and publication, never by name (4.2, 4.3)
  const sourceUrl = field(m.source, 'url')
  if (typeof sourceUrl === 'string') {
    const path = field(m.source, 'path')
    const same = await catalogue.sameSource(sourceUrl, typeof path === 'string' ? path : undefined, id)
    if (same.length) add('warning', 'DUPLICATE_SOURCE', '/source', 'Another record points to the same source location', { relatedIds: same })
  }
  const publications = list(m.publications).filter(isObject)
  const duplicates = await catalogue.samePublications(
    publications.map((p) => ({ kind: String(p.kind), locator: String(p.locator) })), id)
  publications.forEach((p, i) => {
    const owners = duplicates.filter((d) => d.kind === p.kind && d.locator === p.locator).map((d) => d.id)
    if (owners.length) add('warning', 'DUPLICATE_PUBLICATION', `/publications/${i}`, `Another record lists ${String(p.locator)}`, { relatedIds: owners })
  })

  // Dates
  const dates: [string, unknown][] = [
    ['/lastUpdated', m.lastUpdated],
    ['/source/updatedAt', field(m.source, 'updatedAt')],
    ...publications.map((p, i): [string, unknown] => [`/publications/${i}/updatedAt`, p.updatedAt]),
  ]
  for (const [location, value] of dates) {
    if (typeof value === 'string' && value > today) add('warning', 'DATE_IN_FUTURE', location, `${value} is in the future`)
  }

  // Status signals (4.6)
  const status = m.lifecycleStatus
  if (m.deprecation !== undefined && status !== 'deprecated' && status !== 'retired') {
    add('warning', 'DEPRECATION_STATUS_MISMATCH', '/deprecation', `Deprecation details are given, but lifecycleStatus is ${String(status ?? 'not set')}`)
  }
  if (status === 'experimental' || status === 'active') {
    const signals: [string, unknown][] = [
      ['/source/status', field(m.source, 'status')],
      ...publications.map((p, i): [string, unknown] => [`/publications/${i}/status`, p.status]),
    ]
    for (const [location, value] of signals) {
      if (typeof value === 'string' && ENDING.test(value)) {
        add('warning', 'LIFECYCLE_SIGNALS_CONFLICT', location, `The source reports "${value}", but lifecycleStatus is ${status}`)
      }
    }
  }

  // Things that could not be confirmed
  const byScheme = new Map<string, Set<string>>()
  for (const p of publications) {
    if (typeof p.nativeVersion !== 'string') continue
    const scheme = String(p.versionScheme ?? '')
    byScheme.set(scheme, (byScheme.get(scheme) ?? new Set()).add(p.nativeVersion))
  }
  if ([...byScheme.values()].some((versions) => versions.size > 1)) {
    add('unverified', 'PUBLICATION_VERSIONS_DIFFER', '/publications', 'Publications state different versions')
  }
  const expression = field(m.license, 'expression')
  if (field(m.license, 'text') !== undefined || (typeof expression === 'string' && expression.includes('LicenseRef-'))) {
    add('unverified', 'LICENSE_NEEDS_REVIEW', '/license', 'The license terms need a person to read them')
  }
  list(m.provenance).forEach((p, i) => {
    if (field(p, 'method') === 'derived') add('unverified', 'DERIVED_VALUE_UNCONFIRMED', `/provenance/${i}`, 'A guessed value has not been confirmed')
  })
  list(m.relations).forEach((_, i) => {
    add('unverified', 'RELATION_UNVERIFIED', `/relations/${i}`, 'The relation has not been confirmed')
  })
  if (m.riskTier === 'unassessed') {
    add('unverified', 'RISK_UNASSESSED', '/riskTier', 'No risk assessment is recorded')
  }
  if (typeof sourceUrl === 'string') {
    add('unverified', 'SOURCE_NOT_CHECKED', '/source/url', 'The source link was not checked')
  } else {
    add('unverified', 'SOURCE_NOT_CHECKABLE', '/source', 'The source has no link that can be checked')
  }

  return findings
}
