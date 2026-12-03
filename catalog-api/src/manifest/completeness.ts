// Stage 4 (completeness, 3.4): the level a valid record reaches, and the
// information it still needs for the next level. Each level includes the
// levels below it.
import { isObject, type Manifest } from './types.js'

export const LEVELS = ['none', 'discoverable', 'assessable', 'adoptable', 'governed'] as const
export type Level = (typeof LEVELS)[number]

export interface Completeness {
  level: Level
  missingForNextLevel: string[]
}

const nonEmpty = (value: unknown) => Array.isArray(value) && value.length > 0
const field = (value: unknown, key: string) => (isObject(value) ? value[key] : undefined)
const publications = (m: Manifest) => (Array.isArray(m.publications) ? m.publications : [])

// What each level adds, as the names of the missing information.
const REQUIREMENTS: [Level, (m: Manifest) => (string | false)[]][] = [
  ['discoverable', (m) => [
    m.description === undefined && 'description',
    !nonEmpty(m.interfaces) && 'interfaces',
  ]],
  ['assessable', (m) => [
    !nonEmpty(m.runtime) && 'runtime',
    !isObject(m.license) && 'license',
    m.capabilityVersion === undefined && !publications(m).some((p) => field(p, 'nativeVersion') !== undefined)
      && 'a version (capabilityVersion or publications[].nativeVersion)',
    m.lifecycleStatus === undefined && field(m.source, 'status') === undefined
      && !publications(m).some((p) => field(p, 'status') !== undefined)
      && 'an availability signal (lifecycleStatus, source.status or publications[].status)',
    field(m.owner, 'name') === undefined && 'owner.name',
  ]],
  ['adoptable', (m) => [
    !Array.isArray(m.setup) && 'setup ([] if nothing is needed)',
    field(m.owner, 'contact') === undefined && 'owner.contact',
    !Array.isArray(m.limitations) && 'limitations ([] if none are known)',
  ]],
  ['governed', (m) => [
    m.riskTier === 'unassessed' && 'a riskTier other than unassessed',
    !isObject(m.assessmentReference) && 'assessmentReference',
  ]],
]

export function completeness(m: Manifest): Completeness {
  let level: Level = 'none'
  for (const [next, requirement] of REQUIREMENTS) {
    const missing = requirement(m).filter((x): x is string => typeof x === 'string')
    if (missing.length) return { level, missingForNextLevel: missing }
    level = next
  }
  return { level, missingForNextLevel: [] }
}
