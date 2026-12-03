import type { Capability } from '../types.ts';
import {
  getFreshnessLabel,
  getProviderName,
  getVerificationBadge,
  formatTypePlural,
} from '../utils/capabilityFormat.ts';
import { ClockIcon, TypeSymbol } from './Icons.tsx';

interface CapabilityCardProps {
  capability: Capability;
  isSaved: boolean;
  isInCompare: boolean;
  onToggleSave: (id: string) => void;
  onAddToCompare: (capability: Capability) => void;
  onOpenDetail: (id: string) => void;
}

export function CapabilityCard({
  capability,
  isSaved,
  isInCompare,
  onToggleSave,
  onAddToCompare,
  onOpenDetail,
}: CapabilityCardProps) {
  const badge = getVerificationBadge(capability.verificationStatus);
  const provider = getProviderName(capability);
  const freshness = getFreshnessLabel(capability);

  return (
    <article className="card cap">
      <div className="cap-head">
        <div className="cap-name">
          <div className="symbol">
            <TypeSymbol type={capability.capabilityType} />
          </div>
          <div>
            <strong>{capability.name}</strong>
            <div className="muted small">{provider}</div>
          </div>
        </div>
        {badge ? (
          <span
            className={`tag ${badge.className}`}
            title={`Verification status: ${badge.label}`}
          >
            {badge.label}
          </span>
        ) : null}
      </div>

      <p>{capability.description || 'No description provided by source.'}</p>

      <div className="freshness">
        <ClockIcon />
        <span>{freshness}</span>
      </div>

      <div className="cap-foot">
        <span className="tag category-tag">
          {formatTypePlural(capability.capabilityType)}
        </span>
        <div className="actions">
          <button
            type="button"
            className="btn mini"
            title={isSaved ? 'Remove from saved' : 'Save capability'}
            aria-label={isSaved ? `Remove ${capability.name} from saved` : `Save ${capability.name}`}
            onClick={() => onToggleSave(capability.id)}
          >
            {isSaved ? '♥' : '♡'}
          </button>
          <button
            type="button"
            className="btn mini"
            disabled={isInCompare}
            title={isInCompare ? 'Already added to Compare' : 'Add to Compare'}
            onClick={() => onAddToCompare(capability)}
          >
            {isInCompare ? '✓ Added' : '＋ Compare'}
          </button>
          <button
            type="button"
            className="btn mini soft"
            title="View details"
            onClick={() => onOpenDetail(capability.id)}
          >
            View
          </button>
        </div>
      </div>
    </article>
  );
}
