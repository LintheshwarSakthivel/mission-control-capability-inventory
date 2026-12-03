import type { Capability } from '../types.ts';
import { CapabilityCard } from './CapabilityCard.tsx';
import { SavedIcon } from './Icons.tsx';

interface SavedItemsViewProps {
  savedCapabilities: Capability[];
  savedIds: string[];
  compareIds: string[];
  onToggleSave: (id: string) => void;
  onAddToCompare: (capability: Capability) => void;
  onOpenDetail: (id: string) => void;
  onExploreCapabilities: () => void;
}

export function SavedItemsView({
  savedCapabilities,
  savedIds,
  compareIds,
  onToggleSave,
  onAddToCompare,
  onOpenDetail,
  onExploreCapabilities,
}: SavedItemsViewProps) {
  return (
    <>
      <h1>Saved Items</h1>
      <p className="sub">
        Your bookmarked capabilities. Details reflect the latest available catalog
        information.
      </p>

      {savedCapabilities.length > 0 ? (
        <div className="grid">
          {savedCapabilities.map((capability) => (
            <CapabilityCard
              key={capability.id}
              capability={capability}
              isSaved={savedIds.includes(capability.id)}
              isInCompare={compareIds.includes(capability.id)}
              onToggleSave={onToggleSave}
              onAddToCompare={onAddToCompare}
              onOpenDetail={onOpenDetail}
            />
          ))}
        </div>
      ) : (
        <div className="card blank">
          <div className="symbol">
            <SavedIcon />
          </div>
          <h2>No saved items yet</h2>
          <p className="muted">
            Save capabilities from the catalog to find them here.
          </p>
          <button
            type="button"
            className="btn primary"
            onClick={onExploreCapabilities}
          >
            Explore capabilities
          </button>
        </div>
      )}
    </>
  );
}
