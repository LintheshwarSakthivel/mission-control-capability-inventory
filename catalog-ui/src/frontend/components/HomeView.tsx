import type { CapabilityTypeTab, CategoriesPayload, PageName } from '../types.ts';
import { formatTypePlural } from '../utils/capabilityFormat.ts';
import { CompareIcon, SavedIcon, TypeSymbol } from './Icons.tsx';

interface HomeViewProps {
  categories: CategoriesPayload | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onNavigate: (page: PageName) => void;
  onSelectCategoryTab: (tab: CapabilityTypeTab) => void;
}

const BROWSE_TYPES: Array<{ tab: Exclude<CapabilityTypeTab, 'all'> }> = [
  { tab: 'skill' },
  { tab: 'mcp_server' },
  { tab: 'agent' },
  { tab: 'model' },
];

export function HomeView({
  categories,
  loading,
  error,
  onRetry,
  onNavigate,
  onSelectCategoryTab,
}: HomeViewProps) {
  const getCountForType = (tab: Exclude<CapabilityTypeTab, 'all'>): number => {
    if (tab === 'model') return 0;
    const match = categories?.capabilityTypes.find((entry) => entry.key === tab);
    return match?.count ?? 0;
  };

  return (
    <>
      <h1>AI Capability Hub</h1>
      <p className="sub">
        Discover, explore and compare AI capabilities across the organization.
      </p>

      <section className="hero">
        <div className="eyebrow">AI capability directory</div>
        <h2>Find the right capability for your work.</h2>
        <p>
          Explore reusable Skills, connected MCP Servers, AI Agents and Models in one
          catalog.
        </p>
        <button
          type="button"
          className="btn primary"
          onClick={() => onNavigate('Capabilities')}
        >
          Explore capabilities →
        </button>
      </section>

      <div className="section-head">
        <h2>Browse by type</h2>
        <span className="muted small">Select a category to filter the catalog</span>
      </div>

      {error ? (
        <div className="card blank" style={{ marginBottom: 18 }}>
          <h3>Unable to load capability categories</h3>
          <p className="muted">{error}</p>
          <button type="button" className="btn primary" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : (
        <div className="grid">
          {BROWSE_TYPES.map(({ tab }) => {
            const count = getCountForType(tab);
            return (
              <button
                key={tab}
                type="button"
                className="card category"
                onClick={() => onSelectCategoryTab(tab)}
              >
                <div className="symbol">
                  <TypeSymbol type={tab} />
                </div>
                <div>
                  <h3>{formatTypePlural(tab)}</h3>
                  <p>
                    {loading && tab !== 'model'
                      ? 'Loading capabilities...'
                      : `${count} listed ${count === 1 ? 'capability' : 'capabilities'}`}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div className="section-head">
        <h2>Quick actions</h2>
      </div>
      <div className="quick-actions">
        <button type="button" className="btn" onClick={() => onNavigate('Compare')}>
          <CompareIcon /> Compare capabilities
        </button>
        <button type="button" className="btn" onClick={() => onNavigate('Saved Items')}>
          <SavedIcon /> Saved items
        </button>
      </div>
    </>
  );
}
