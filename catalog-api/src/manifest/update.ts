// Rules when a capability record is updated (5.3), using the version rules
// in 4.5 and the availability states in 4.6.
import { linkId } from './consistency.js'
import { isObject, type Finding, type Manifest, type Severity } from './types.js'

// 4.6: allowed changes of lifecycleStatus (to be confirmed with Mission 3)
const TRANSITIONS: Record<string, string[]> = {
  experimental: ['active', 'deprecated', 'retired'],
  active: ['deprecated'],
  deprecated: ['active', 'retired'],
  retired: [],
}

const SEMVER_CORE = /^(\d+)\.(\d+)\.(\d+)/

function parseVersion(value: unknown) {
  const match = typeof value === 'string' ? SEMVER_CORE.exec(value) : null
  return match ? match.slice(1, 4).map(Number) as [number, number, number] : undefined
}

function compare(a: number[], b: number[]) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

const keys = (value: unknown, key: (item: unknown) => string | undefined) =>
  new Set((Array.isArray(value) ? value : []).map(key).filter((k): k is string => k !== undefined))
const field = (value: unknown, name: string) => (isObject(value) ? value[name] : undefined)

// 4.5: an interface, use case or component removed (or the type changed) is
// breaking; an interface, use case, component or dependency added is additive.
function changeImpact(previous: Manifest, next: Manifest): 'breaking' | 'additive' | 'information' {
  const interfaceKey = (i: unknown) => JSON.stringify(['type', 'transport', 'specVersion', 'contractRef'].map((k) => field(i, k)))
  const groups = [
    { key: interfaceKey, previous: previous.interfaces, next: next.interfaces, additiveOnly: false },
    { key: (u: unknown) => field(u, 'title') as string | undefined, previous: previous.supportedUseCases, next: next.supportedUseCases, additiveOnly: false },
    { key: linkId, previous: previous.components, next: next.components, additiveOnly: false },
    { key: (d: unknown) => field(d, 'id') as string | undefined, previous: previous.dependencies, next: next.dependencies, additiveOnly: true },
  ]
  let additive = false
  for (const g of groups) {
    const before = keys(g.previous, g.key)
    const after = keys(g.next, g.key)
    if (!g.additiveOnly && [...before].some((k) => !after.has(k))) return 'breaking'
    if ([...after].some((k) => !before.has(k))) additive = true
  }
  if (previous.capabilityType !== next.capabilityType) return 'breaking'
  return additive ? 'additive' : 'information'
}

export function checkUpdate(previous: Manifest, next: Manifest, pathId: string): Finding[] {
  const findings: Finding[] = []
  const add = (severity: Severity, code: string, location: string, message: string, hint?: string) =>
    findings.push({ severity, stage: 'consistency', code, location, message, ...(hint && { hint }) })

  if (next.id !== pathId) {
    add('error', 'IDENTITY_CHANGED', '/id', `The id cannot change (was ${pathId})`, 'An id is assigned once and never changed')
  }

  const before = previous.lifecycleStatus as string | undefined
  const after = next.lifecycleStatus as string | undefined
  if (before !== undefined && after === undefined) {
    add('warning', 'LIFECYCLE_STATUS_REMOVED', '/lifecycleStatus', `The declared status (${before}) was removed`)
  } else if (before !== undefined && after !== undefined && before !== after && !TRANSITIONS[before]?.includes(after)) {
    add('error', 'LIFECYCLE_TRANSITION_NOT_ALLOWED', '/lifecycleStatus', `lifecycleStatus cannot change from ${before} to ${after}`,
      TRANSITIONS[before]?.length ? `Allowed from ${before}: ${TRANSITIONS[before].join(', ')}` : `${before} is final`)
  }

  const impact = changeImpact(previous, next)
  const oldVersion = parseVersion(previous.capabilityVersion)
  const newVersion = parseVersion(next.capabilityVersion)
  if (oldVersion && newVersion) {
    if (compare(newVersion, oldVersion) < 0) {
      add('error', 'VERSION_DECREASED', '/capabilityVersion', `The version went down from ${String(previous.capabilityVersion)} to ${String(next.capabilityVersion)}`)
    } else if (impact === 'breaking' && newVersion[0] <= oldVersion[0]) {
      add('error', 'INSUFFICIENT_VERSION_BUMP', '/capabilityVersion', 'A breaking change (something removed, or the type changed) needs a new major version', `Use ${oldVersion[0] + 1}.0.0`)
    } else if (impact === 'additive' && compare(newVersion, [oldVersion[0], oldVersion[1] + 1, 0]) < 0) {
      add('error', 'INSUFFICIENT_VERSION_BUMP', '/capabilityVersion', 'An additive change (something added) needs at least a new minor version', `Use ${oldVersion[0]}.${oldVersion[1] + 1}.0`)
    }
  } else if (impact !== 'information' && (previous.capabilityVersion !== undefined || next.capabilityVersion !== undefined)) {
    add('unverified', 'VERSION_NOT_COMPARABLE', '/capabilityVersion', 'The versions cannot be compared')
  }

  return findings
}
