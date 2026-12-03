// Shared types for the manifest validator. Section numbers refer to the
// Mission 4 "AI Capability Standards" v0.1 document.

export type Severity = 'error' | 'warning' | 'unverified'
export type Stage = 'readability' | 'structure' | 'consistency' | 'completeness'

// 5.4: what each finding contains
export interface Finding {
  severity: Severity
  stage: Stage
  code: string
  location?: string // JSON Pointer, e.g. /interfaces/0/type
  line?: number
  column?: number
  message: string
  hint?: string
  relatedIds?: string[]
}

export type Manifest = Record<string, unknown>

export const SUPPORTED_SCHEMA_VERSIONS = ['0.1']

// 4.1: namespace/name, lowercase, words joined with hyphens; the namespace may contain dots
export const ID_PATTERN = /^[a-z0-9]+([.-][a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*$/

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function pointer(base: string, key: string | number) {
  return `${base}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`
}
