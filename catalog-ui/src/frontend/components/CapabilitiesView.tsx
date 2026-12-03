import { useEffect, useRef, useState } from 'react';
import { ApiClientError, fetchCapabilities } from '../api/capabilitiesApi.ts';
import type { Capability, CapabilityTypeTab } from '../types.ts';
import { formatTypePlural } from '../utils/capabilityFormat.ts';
import { CapabilityCard } from './CapabilityCard.tsx';
import { GridIcon } from './Icons.tsx';

interface CapabilitiesViewProps {
  activeType: CapabilityTypeTab;
  searchQuery: string;
  savedIds: string[];
  compareIds: string[];
  onSelectType: (tab: CapabilityTypeTab) => void;
  onSearchChange: (value: string) => void;
  onToggleSave: (id: string) => void;
  onAddToCompare: (capability: Capability) => void;
  onOpenDetail: (id: string) => void;
}

const TYPE_TABS: CapabilityTypeTab[] = ['all', 'skill', 'mcp_server', 'agent', 'model'];

export function CapabilitiesView({
  activeType,
  searchQuery,
  savedIds,
  compareIds,
  onSelectType,
  onSearchChange,
  onToggleSave,
  onAddToCompare,
  onOpenDetail,
}: CapabilitiesViewProps) {
  const [items, setItems] = useState<Capability[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activeType === 'model') {
      setItems([]);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    const delayMs = searchQuery.trim().length > 0 ? 180 : 0;

    setLoading(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        const result = await fetchCapabilities(
          {
            type: activeType === 'all' ? undefined : activeType,
            search: searchQuery,
          },
          controller.signal,
        );
        setItems(result.data);
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        const message =
          err instanceof ApiClientError
            ? `${err.message} (${err.code})`
            : 'Failed to load capabilities from the server.';
        setError(message);
        setItems([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeType, searchQuery, reloadNonce]);

  return (
    <>
      <h1>Capabilities</h1>
      <p className="sub">
        Browse and discover Skills, MCP Servers, AI Agents and Models.
      </p>

      <div className="tabs" role="tablist" aria-label="Capability types">
        {TYPE_TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeType === tab}
            className={`tab ${activeType === tab ? 'active' : ''}`}
            onClick={() => onSelectType(tab)}
          >
            {formatTypePlural(tab)}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div className="search-wrap">
          <input
            ref={searchInputRef}
            className="search"
            type="text"
            placeholder="Search by name, provider or description…"
            aria-label="Search capabilities"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
          />
          {searchQuery ? (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                onSearchChange('');
                searchInputRef.current?.focus();
              }}
            >
              ×
            </button>
          ) : null}
        </div>
      </div>

      <div className="section-head" style={{ marginTop: 0 }}>
        <h3>
          {loading
            ? 'Loading capabilities…'
            : `${items.length} ${items.length === 1 ? 'capability' : 'capabilities'}`}
        </h3>
        <span className="counter">
          {activeType === 'all' ? 'All types' : formatTypePlural(activeType)} · Live
          catalogue data
        </span>
      </div>

      {error ? (
        <div className="card blank">
          <div className="symbol">
            <GridIcon />
          </div>
          <h2>Unable to load capabilities</h2>
          <p className="muted">{error}</p>
          <button
            type="button"
            className="btn primary"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="card blank">
          <div className="symbol">
            <GridIcon />
          </div>
          <h2>Loading capabilities</h2>
          <p className="muted">Fetching records from the catalogue API…</p>
        </div>
      ) : items.length > 0 ? (
        <div className="grid">
          {items.map((capability) => (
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
            <GridIcon />
          </div>
          <h2>No capabilities found</h2>
          <p className="muted">
            {activeType === 'model'
              ? 'Models are not yet available in the catalogue API.'
              : 'Try a different search or clear your filters.'}
          </p>
          {searchQuery ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                onSearchChange('');
                searchInputRef.current?.focus();
              }}
            >
              Clear search
            </button>
          ) : activeType !== 'all' ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => onSelectType('all')}
            >
              View all capabilities
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}
