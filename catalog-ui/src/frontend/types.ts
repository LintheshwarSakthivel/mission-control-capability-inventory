import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  Capability,
  CapabilityType,
  CategoriesPayload,
  VerificationStatus,
} from '../models/capability.model.ts';

export type {
  ApiErrorResponse,
  ApiSuccessResponse,
  Capability,
  CapabilityType,
  CategoriesPayload,
  VerificationStatus,
};

export type PageName =
  | 'Home'
  | 'Capabilities'
  | 'AI Capability Radar'
  | 'Compare'
  | 'Saved Items'
  | 'Contribute'
  | 'Capability Details';

export type CapabilityTypeTab = 'all' | CapabilityType | 'model';

export interface NotificationItem {
  id: number;
  title: string;
  item: string;
  body: string;
  time: string;
  unread: boolean;
  targetCapabilityId: string;
}

export interface CapabilitiesMeta {
  total?: number;
  countsByType?: Record<CapabilityType, number>;
  [key: string]: unknown;
}

export interface CategoriesMeta {
  totalCapabilityTypes?: number;
  totalFunctionalCategories?: number;
  totalCapabilities?: number;
  [key: string]: unknown;
}
