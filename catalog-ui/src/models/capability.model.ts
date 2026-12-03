// Records served by catalog-api: a Mission 4 capability manifest (standard
// v0.1, Sections 1 and 3) plus its completeness level (3.4). Only the fields
// this UI reads are typed; the rest of the manifest is passed through.

export type CapabilityType = 'skill' | 'mcp_server' | 'agent'

// Not defined by the Mission 4 standard or catalog-api. Records never carry it,
// so the UI shows no verification badge (decision on hold).
export type VerificationStatus = 'verified' | 'needs_review' | 'pending'

export type CompletenessLevel = 'none' | 'discoverable' | 'assessable' | 'adoptable' | 'governed'

export interface Completeness {
  level: CompletenessLevel
  missingForNextLevel: string[]
}

export interface Capability {
  schemaVersion: string
  id: string
  name: string
  capabilityType: CapabilityType
  capabilityVersion?: string
  description?: string
  supportedUseCases?: { title: string; description?: string }[]
  documentation?: string
  limitations?: string[]
  'x-classification'?: { category?: string; subcategories?: string[] }
  source: {
    type: 'repository' | 'registry' | 'provider' | 'other'
    url?: string
    path?: string
    repositoryId?: string
    status?: string
    updatedAt?: string
    registry?: string
    identifier?: string
    description?: string
  }
  owner?: { name?: string; contact?: string; affiliation?: 'internal' | 'external' }
  lifecycleStatus?: string
  lastUpdated?: string
  riskTier: string
  interfaces?: { type?: string; transport?: string; contractRef?: string; description?: string }[]
  runtime?: { kind?: string; detail?: string }[]
  verificationStatus?: VerificationStatus
  // Added by the UI's API client from the record's completeness.
  completeness: Completeness
  [field: string]: unknown
}

export interface ApiSuccessResponse<T> {
  data: T
  meta?: Record<string, unknown>
}

// catalog-api errors are RFC 9457 problem details; validation errors also
// carry the findings (standard 5.4).
export interface ApiErrorResponse {
  type: string
  title: string
  status: number
  detail?: string
  findings?: { severity: string; code: string; location?: string; message: string }[]
}

export interface CategoriesPayload {
  capabilityTypes: { key: CapabilityType; count: number }[]
  // [Proposal] functional categories (standard 2.2)
  functionalCategories: { code: string; covers: string; subcategories: string[] }[]
}
