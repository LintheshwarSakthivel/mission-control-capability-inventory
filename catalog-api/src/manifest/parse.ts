// Stage 1 (readability, 5.1): read a manifest written in YAML or JSON (1).
// JSON is parsed as YAML 1.2, so both get the same duplicate-key check (5.6 rule 2).
import { isMap, isScalar, isSeq, LineCounter, parseAllDocuments, Scalar, type YAMLError } from 'yaml'
import { pointer, type Finding, type Manifest } from './types.js'

export interface ParseResult {
  manifest?: Manifest
  findings: Finding[]
  locate: (location: string) => { line: number; column: number } | undefined
}

const DATE_LIKE = /^\d{4}-\d{2}-\d{2}$/
// 5.6 rule 1: dates and version numbers must be quoted
const VERSION_FIELDS = [/^\/schemaVersion$/, /^\/capabilityVersion$/, /^\/publications\/\d+\/nativeVersion$/]

export function parseManifest(text: string): ParseResult {
  const lineCounter = new LineCounter()
  const offsets = new Map<string, number>()
  const findings: Finding[] = []

  const locate = (location: string) => {
    // Fall back to the nearest parent that exists in the source.
    for (let p = location; ; p = p.slice(0, p.lastIndexOf('/'))) {
      const offset = offsets.get(p)
      if (offset !== undefined) {
        const { line, col } = lineCounter.linePos(offset)
        return { line, column: col }
      }
      if (p === '') return undefined
    }
  }

  const docs = parseAllDocuments(text, { lineCounter, uniqueKeys: true, version: '1.2' })
  const errors: YAMLError[] = Array.from(docs).flatMap((d) => d.errors)
  if (errors.length) {
    for (const e of errors) {
      findings.push({
        severity: 'error',
        stage: 'readability',
        code: e.code === 'DUPLICATE_KEY' ? 'DUPLICATE_KEY' : 'YAML_SYNTAX_ERROR',
        message: e.message.split('\n')[0],
        line: e.linePos?.[0].line,
        column: e.linePos?.[0].col,
      })
    }
    return { findings, locate }
  }

  if (docs.length !== 1 || !isMap(docs[0].contents)) {
    findings.push({
      severity: 'error',
      stage: 'readability',
      code: 'NOT_A_MAPPING',
      message: 'The file must contain exactly one record (a single mapping of field names to values)',
    })
    return { findings, locate }
  }

  const walk = (node: unknown, location: string) => {
    if (isMap(node)) {
      for (const pair of node.items) {
        const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key)
        const child = pointer(location, key)
        if (isScalar(pair.key) && pair.key.range) offsets.set(child, pair.key.range[0])
        walk(pair.value, child)
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, i) => {
        const child = pointer(location, i)
        if ((isMap(item) || isSeq(item) || isScalar(item)) && item.range) offsets.set(child, item.range[0])
        walk(item, child)
      })
    } else if (isScalar(node) && node.type === Scalar.PLAIN) {
      const looksLikeDate = typeof node.value === 'string' && DATE_LIKE.test(node.value)
      if (looksLikeDate || VERSION_FIELDS.some((re) => re.test(location))) {
        findings.push({
          severity: 'warning',
          stage: 'structure',
          code: 'YAML_PORTABILITY',
          location,
          message: 'Unquoted value that some YAML readers convert to a date or number',
          hint: 'Put dates and version numbers in quotes',
        })
      }
    }
  }
  offsets.set('', 0)
  walk(docs[0].contents, '')

  return { manifest: docs[0].toJS() as Manifest, findings, locate }
}
