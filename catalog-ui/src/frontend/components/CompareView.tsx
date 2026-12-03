import type { Capability } from '../types.ts';
import {
  formatTypePlural,
  formatTypeSingular,
  getProviderName,
  getSourceLocation,
  getVerificationBadge,
} from '../utils/capabilityFormat.ts';
import { CompareIcon, TrashIcon } from './Icons.tsx';

interface CompareViewProps {
  selectedCapabilities: Capability[];
  onRemoveCompare: (id: string) => void;
  onClearCompare: () => void;
  onBrowseCapabilities: () => void;
}

export function CompareView({
  selectedCapabilities,
  onRemoveCompare,
  onClearCompare,
  onBrowseCapabilities,
}: CompareViewProps) {
  if (selectedCapabilities.length === 0) {
    return (
      <>
        <h1>Compare capabilities</h1>
        <p className="sub">Compare up to three capabilities of the same type.</p>
        <div className="card blank">
          <div className="symbol">
            <CompareIcon />
          </div>
          <h2>No capabilities selected</h2>
          <p className="muted">
            Choose up to three items of the same type from the Capabilities page and add
            them to Compare.
          </p>
          <button type="button" className="btn primary" onClick={onBrowseCapabilities}>
            Browse capabilities
          </button>
        </div>
      </>
    );
  }

  const groupType = selectedCapabilities[0].capabilityType;

  return (
    <>
      <h1>Compare capabilities</h1>
      <p className="sub">Compare up to three capabilities of the same type.</p>

      <div className="section-head" style={{ marginTop: 0 }}>
        <span className="tag">{formatTypePlural(groupType)} comparison</span>
        <span className="counter">{selectedCapabilities.length} of 3 selected</span>
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Comparison</th>
              {selectedCapabilities.map((item) => (
                <th key={item.id}>
                  <div className="compare-head-cell">
                    <span>{item.name}</span>
                    <button
                      type="button"
                      className="trash"
                      title={`Remove ${item.name} from comparison`}
                      aria-label={`Remove ${item.name}`}
                      onClick={() => onRemoveCompare(item.id)}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>Type</th>
              {selectedCapabilities.map((item) => (
                <td key={item.id}>{formatTypePlural(item.capabilityType)}</td>
              ))}
            </tr>
            <tr>
              <th>Provider</th>
              {selectedCapabilities.map((item) => (
                <td key={item.id}>{getProviderName(item)}</td>
              ))}
            </tr>
            <tr>
              <th>Description</th>
              {selectedCapabilities.map((item) => (
                <td key={item.id}>{item.description || 'No description provided.'}</td>
              ))}
            </tr>
            {selectedCapabilities.some((item) => item.verificationStatus) ? (
              <tr>
                <th>Verification</th>
                {selectedCapabilities.map((item) => (
                  <td key={item.id}>
                    {getVerificationBadge(item.verificationStatus)?.label ?? '—'}
                  </td>
                ))}
              </tr>
            ) : null}
            <tr>
              <th>Source</th>
              {selectedCapabilities.map((item) => (
                <td key={item.id}>{getSourceLocation(item)}</td>
              ))}
            </tr>
            <tr>
              <th>Typical use case</th>
              {selectedCapabilities.map((item) => (
                <td key={item.id}>
                  {item.supportedUseCases && item.supportedUseCases.length > 0
                    ? item.supportedUseCases.map((u) => u.title).join('; ')
                    : 'Not specified'}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="compare-actions">
        <button type="button" className="btn" onClick={onBrowseCapabilities}>
          ＋ Add another {formatTypeSingular(groupType)}
        </button>
        <button type="button" className="btn" onClick={onClearCompare}>
          Clear comparison
        </button>
      </div>
    </>
  );
}
