// Runs the validation stages (5.1) in order. A record with any error is not
// valid and must be rejected; warnings and unverified findings are returned
// with an accepted record (5.2).
import { checkConsistency, type Catalogue } from './consistency.js'
import { completeness, type Completeness } from './completeness.js'
import { checkStructure } from './structure.js'
import { checkUpdate } from './update.js'
import type { Finding, Manifest } from './types.js'

export interface ValidationOptions {
  // create: a new record (DUPLICATE_ID applies); update: replaces `previous`;
  // check: re-validates a stored record.
  mode: 'create' | 'update' | 'check'
  previous?: Manifest
  pathId?: string
}

export interface Validation {
  valid: boolean
  findings: Finding[]
  completeness?: Completeness
}

const SEVERITY_ORDER = { error: 0, warning: 1, unverified: 2 }
const STAGE_ORDER = { readability: 0, structure: 1, consistency: 2, completeness: 3 }

export const hasErrors = (findings: Finding[]) => findings.some((f) => f.severity === 'error')

export async function validateManifest(
  manifest: Manifest,
  catalogue: Catalogue,
  options: ValidationOptions,
  earlier: Finding[] = [],
): Promise<Validation> {
  const findings = [...earlier, ...checkStructure(manifest, await catalogue.categories())]

  // Later stages assume a structurally valid record.
  if (!hasErrors(findings)) {
    const today = new Date().toISOString().slice(0, 10)
    findings.push(...await checkConsistency(manifest, catalogue, options.mode === 'create', today))
    if (options.mode === 'update' && options.previous && options.pathId) {
      findings.push(...checkUpdate(options.previous, manifest, options.pathId))
    }
  }

  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage])
  const valid = !hasErrors(findings)
  return { valid, findings, ...(valid && { completeness: completeness(manifest) }) }
}
