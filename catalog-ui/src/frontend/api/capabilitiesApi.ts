// Client for catalog-api (contract: catalog-api/openapi.yaml). The dev server
// proxies /api/* to catalog-api, which serves the same paths without /api.
import type { Completeness } from '../../models/capability.model.ts';
import type {
  ApiErrorResponse,
  CapabilitiesMeta,
  Capability,
  CapabilityType,
  CategoriesMeta,
  CategoriesPayload,
} from '../types.ts';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

// catalog-api response shapes
interface ApiRecord {
  manifest: Omit<Capability, 'completeness'>;
  completeness: Completeness;
}

interface ApiPage {
  data: ApiRecord[];
  page: { limit: number; offset: number; total: number };
}

interface ApiCategories {
  note: string;
  data: CategoriesPayload['functionalCategories'];
}

const PAGE_SIZE = 100; // catalog-api's largest page
const CAPABILITY_TYPES: CapabilityType[] = ['skill', 'mcp_server', 'agent'];

async function requestJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
    signal,
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiClientError(
      response.status,
      'INVALID_RESPONSE',
      'Unable to parse server response.',
    );
  }

  if (!response.ok) {
    // RFC 9457 problem details; validation errors list their findings.
    const problem = payload as Partial<ApiErrorResponse>;
    const code =
      problem.findings?.find((f) => f.severity === 'error')?.code || `HTTP_${response.status}`;
    const message =
      problem.detail || problem.title || `Request failed with status ${response.status}.`;
    throw new ApiClientError(response.status, code, message);
  }

  return payload as T;
}

const toCapability = (record: ApiRecord): Capability =>
  ({ ...record.manifest, completeness: record.completeness }) as Capability;

export interface FetchCapabilitiesParams {
  type?: CapabilityType;
  search?: string;
}

// Saved Items and Compare look records up in this list, so every page is read.
export async function fetchCapabilities(
  params: FetchCapabilitiesParams = {},
  signal?: AbortSignal,
): Promise<{ data: Capability[]; meta: CapabilitiesMeta }> {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (params.type) {
    query.set('capabilityType', params.type);
  }
  const trimmedSearch = params.search?.trim();
  if (trimmedSearch) {
    query.set('q', trimmedSearch);
  }

  const data: Capability[] = [];
  let total = 0;
  do {
    query.set('offset', String(data.length));
    const result = await requestJson<ApiPage>(`/api/capabilities?${query}`, signal);
    data.push(...result.data.map(toCapability));
    total = result.page.total;
    if (result.data.length === 0) break;
  } while (data.length < total);

  return { data, meta: { total } };
}

export async function fetchCapabilityById(
  id: string,
  signal?: AbortSignal,
): Promise<{ data: Capability; meta: Record<string, unknown> }> {
  const segments = id.split('/');
  const path =
    segments.length === 2
      ? `/api/capabilities/${encodeURIComponent(segments[0])}/${encodeURIComponent(segments[1])}`
      : `/api/capabilities/${encodeURIComponent(id)}`;

  const record = await requestJson<ApiRecord>(path, signal);
  return { data: toCapability(record), meta: {} };
}

// Home shows a count per capability type: read from each type's page total.
export async function fetchCategories(
  signal?: AbortSignal,
): Promise<{ data: CategoriesPayload; meta: CategoriesMeta }> {
  const [categories, pages] = await Promise.all([
    requestJson<ApiCategories>('/api/categories', signal),
    Promise.all(
      CAPABILITY_TYPES.map((type) =>
        requestJson<ApiPage>(`/api/capabilities?capabilityType=${type}&limit=1`, signal),
      ),
    ),
  ]);

  const capabilityTypes = CAPABILITY_TYPES.map((key, i) => ({ key, count: pages[i].page.total }));
  return {
    data: { capabilityTypes, functionalCategories: categories.data },
    meta: {
      totalCapabilityTypes: capabilityTypes.length,
      totalFunctionalCategories: categories.data.length,
      totalCapabilities: capabilityTypes.reduce((sum, t) => sum + t.count, 0),
      note: categories.note,
    },
  };
}
