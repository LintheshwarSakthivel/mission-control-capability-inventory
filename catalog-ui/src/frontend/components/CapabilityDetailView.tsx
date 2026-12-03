import { useEffect, useState } from 'react';
import { ApiClientError, fetchCapabilityById } from '../api/capabilitiesApi.ts';
import type { Capability } from '../types.ts';
import {
  formatTypePlural,
  getFreshnessLabel,
  getProviderName,
  getSourceLocation,
  getVerificationBadge,
} from '../utils/capabilityFormat.ts';
import { GridIcon } from './Icons.tsx';

interface CapabilityDetailViewProps {
  capabilityId: string;
  isSaved: boolean;
  isInCompare: boolean;
  onBack: () => void;
  onToggleSave: (id: string) => void;
  onAddToCompare: (capability: Capability) => void;
}

export function CapabilityDetailView({
  capabilityId,
  isSaved,
  isInCompare,
  onBack,
  onToggleSave,
  onAddToCompare,
}: CapabilityDetailViewProps) {
  const [capability, setCapability] = useState<Capability | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchCapabilityById(capabilityId, controller.signal)
      .then((res) => {
        setCapability(res.data);
        setError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        const message =
          err instanceof ApiClientError
            ? `${err.message} (${err.code})`
            : 'Unable to load capability details.';
        setError(message);
        setCapability(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [capabilityId, reloadNonce]);

  if (loading) {
    return (
      <>
        <button type="button" className="btn" onClick={onBack}>
          ← Back to capabilities
        </button>
        <div className="card blank" style={{ marginTop: 26 }}>
          <div className="symbol">
            <GridIcon />
          </div>
          <h2>Loading capability details</h2>
          <p className="muted">Fetching record {capabilityId}…</p>
        </div>
      </>
    );
  }

  if (error || !capability) {
    return (
      <>
        <button type="button" className="btn" onClick={onBack}>
          ← Back to capabilities
        </button>
        <div className="card blank" style={{ marginTop: 26 }}>
          <div className="symbol">
            <GridIcon />
          </div>
          <h2>Capability unavailable</h2>
          <p className="muted">{error || 'The requested capability could not be loaded.'}</p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
            <button type="button" className="btn" onClick={onBack}>
              Back to capabilities
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </button>
          </div>
        </div>
      </>
    );
  }

  const badge = getVerificationBadge(capability.verificationStatus);
  const provider = getProviderName(capability);
  const freshness = getFreshnessLabel(capability);
  const sourceLocation = getSourceLocation(capability);

  return (
    <>
      <button type="button" className="btn" onClick={onBack}>
        ← Back to capabilities
      </button>

      <div className="section-head" style={{ marginTop: 26 }}>
        <div>
          <h1>{capability.name}</h1>
          <p className="sub" style={{ margin: '5px 0 0' }}>
            {provider} · {formatTypePlural(capability.capabilityType)}
          </p>
        </div>

        <div className="detail-actions">
          <button
            type="button"
            className="btn"
            onClick={() => onToggleSave(capability.id)}
          >
            {isSaved ? '♥ Saved' : '♡ Save'}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={isInCompare}
            title={isInCompare ? 'Already added to Compare' : 'Add to Compare'}
            onClick={() => onAddToCompare(capability)}
          >
            {isInCompare ? '✓ Added' : '＋ Add to Compare'}
          </button>
        </div>
      </div>

      <div className="detail">
        <div className="card">
          <h2>Overview</h2>
          <p className="muted">
            {capability.description || 'No description provided by source.'}
          </p>

          <div className="freshness-detail">
            <span>◷</span>
            <span>{freshness}</span>
            <span>·</span>
            <span>
              Source type: {capability.source.type}
              {capability.source.status ? ` (${capability.source.status})` : ''}
            </span>
          </div>

          <h3 style={{ marginTop: 28 }}>Typical use case</h3>
          {capability.supportedUseCases && capability.supportedUseCases.length > 0 ? (
            <ul className="detail-list">
              {capability.supportedUseCases.map((useCase) => (
                <li key={useCase.title}>
                  <strong style={{ color: '#202638' }}>{useCase.title}</strong>
                  {useCase.description ? ` — ${useCase.description}` : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No use cases provided by source.</p>
          )}

          <h3 style={{ marginTop: 28 }}>Documentation and integrations</h3>
          <div className="detail-meta-block">
            <div>
              <strong style={{ color: '#202638' }}>Source:</strong>{' '}
              {capability.source.url ? (
                <a
                  className="detail-link"
                  href={capability.source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {sourceLocation}
                </a>
              ) : (
                <span>{sourceLocation}</span>
              )}
            </div>

            {capability.documentation ? (
              <div>
                <strong style={{ color: '#202638' }}>Documentation:</strong>{' '}
                <a
                  className="detail-link"
                  href={capability.documentation}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {capability.documentation}
                </a>
              </div>
            ) : null}

            {capability.interfaces && capability.interfaces.length > 0 ? (
              <div>
                <strong style={{ color: '#202638' }}>Interfaces:</strong>
                <ul className="detail-list">
                  {capability.interfaces.map((iface, index) => (
                    <li key={`${iface.type}-${index}`}>
                      {iface.type}
                      {iface.transport ? ` (${iface.transport})` : ''}
                      {iface.contractRef ? (
                        <>
                          {' — '}
                          <a
                            className="detail-link"
                            href={iface.contractRef}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Contract reference
                          </a>
                        </>
                      ) : null}
                      {iface.description ? ` — ${iface.description}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {capability.runtime && capability.runtime.length > 0 ? (
              <div>
                <strong style={{ color: '#202638' }}>Runtime:</strong>{' '}
                {capability.runtime
                  .map((rt) => (rt.detail ? `${rt.kind} (${rt.detail})` : rt.kind))
                  .join(', ')}
              </div>
            ) : null}

            {capability.limitations && capability.limitations.length > 0 ? (
              <div>
                <strong style={{ color: '#202638' }}>Limitations:</strong>
                <ul className="detail-list">
                  {capability.limitations.map((limitation, idx) => (
                    <li key={idx}>{limitation}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>

        <div className="card">
          <h2>At a glance</h2>
          <div className="line">
            <span className="muted">Type</span>
            <strong>{formatTypePlural(capability.capabilityType)}</strong>
          </div>
          <div className="line">
            <span className="muted">Identifier</span>
            <strong>{capability.id}</strong>
          </div>
          <div className="line">
            <span className="muted">Provider</span>
            <strong>{provider}</strong>
          </div>
          {badge ? (
            <div className="line">
              <span className="muted">Verification status</span>
              <span className={`tag ${badge.className}`}>{badge.label}</span>
            </div>
          ) : null}
          <div className="line">
            <span className="muted">Lifecycle status</span>
            <strong>{capability.lifecycleStatus || 'Not specified'}</strong>
          </div>
          <div className="line">
            <span className="muted">Risk tier</span>
            <strong>{capability.riskTier}</strong>
          </div>
          <div className="line">
            <span className="muted">Category</span>
            <strong>{capability['x-classification']?.category || 'Uncategorized'}</strong>
          </div>
          <div className="line">
            <span className="muted">Version</span>
            <strong>{capability.capabilityVersion || 'Not specified'}</strong>
          </div>
          <div className="line">
            <span className="muted">Last updated</span>
            <strong>{capability.lastUpdated || 'Not available'}</strong>
          </div>
        </div>
      </div>
    </>
  );
}
