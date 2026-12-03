import type { Capability, CapabilityTypeTab, VerificationStatus } from '../types.ts';

export function formatTypePlural(type: CapabilityTypeTab | string): string {
  switch (type) {
    case 'skill':
      return 'Skills';
    case 'mcp_server':
      return 'MCP Servers';
    case 'agent':
      return 'AI Agents';
    case 'model':
      return 'Models';
    case 'all':
      return 'All capabilities';
    default:
      return type;
  }
}

export function formatTypeSingular(type: CapabilityTypeTab | string): string {
  switch (type) {
    case 'skill':
      return 'Skill';
    case 'mcp_server':
      return 'MCP Server';
    case 'agent':
      return 'AI Agent';
    case 'model':
      return 'Model';
    default:
      return type;
  }
}

// catalog-api records carry no verificationStatus (not in the Mission 4
// standard; decision on hold), so there is no badge when it is missing.
export function getVerificationBadge(status: VerificationStatus | undefined): {
  label: string;
  className: string;
} | null {
  if (status === undefined) return null;
  switch (status) {
    case 'verified':
      return { label: 'Verified', className: 'approved' };
    case 'needs_review':
      return { label: 'Needs Review', className: 'review' };
    case 'pending':
    default:
      return { label: 'Pending', className: 'available' };
  }
}

export function getProviderName(capability: Capability): string {
  if (capability.owner?.name) {
    return capability.owner.name;
  }
  if (capability.source.registry) {
    return capability.source.registry;
  }
  return `Source: ${capability.source.type}`;
}

export function getFreshnessLabel(capability: Capability): string {
  if (capability.lastUpdated) {
    return `Updated ${capability.lastUpdated}`;
  }
  if (capability.source.updatedAt) {
    return `Source updated ${capability.source.updatedAt}`;
  }
  return 'Update time unavailable';
}

export function getSourceLocation(capability: Capability): string {
  if (capability.source.url) {
    return capability.source.path
      ? `${capability.source.url} (${capability.source.path})`
      : capability.source.url;
  }
  if (capability.source.registry && capability.source.identifier) {
    return `${capability.source.registry}: ${capability.source.identifier}`;
  }
  if (capability.source.description) {
    return capability.source.description;
  }
  return capability.source.type;
}
