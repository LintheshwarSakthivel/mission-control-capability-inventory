import { useState } from 'react';

const RADAR_DIMENSIONS = [
  'Coverage',
  'Integration',
  'Documentation',
  'Governance',
  'Adoption',
  'Maturity',
] as const;

const RADAR_MOCK: Record<string, number[]> = {
  'All capabilities': [82, 74, 88, 68, 71, 79],
  Skills: [90, 78, 86, 72, 82, 84],
  'MCP Servers': [76, 88, 80, 70, 68, 77],
  'AI Agents': [84, 72, 82, 66, 75, 73],
  Models: [88, 70, 90, 74, 69, 81],
};

const RADAR_OPTIONS = Object.keys(RADAR_MOCK);

function getPoint(cx: number, cy: number, radius: number, index: number, total: number) {
  const angle = -Math.PI / 2 + (Math.PI * 2 * index) / total;
  return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius] as const;
}

export function RadarView() {
  const [radarType, setRadarType] = useState<string>('All capabilities');
  const values = RADAR_MOCK[radarType] ?? RADAR_MOCK['All capabilities'];

  const cx = 260;
  const cy = 185;
  const r = 125;
  const n = RADAR_DIMENSIONS.length;

  const scorePoints = values
    .map((val, idx) => getPoint(cx, cy, (r * val) / 100, idx, n).join(','))
    .join(' ');

  return (
    <>
      <h1>AI Capability Radar</h1>
      <p className="sub">
        Explore an illustrative view of capability readiness across key dimensions.
      </p>

      <div className="section-head" style={{ marginTop: 0 }}>
        <div>
          <h2 style={{ margin: 0 }}>Capability readiness overview</h2>
          <p className="muted small" style={{ margin: '5px 0 0' }}>
            Select a category to explore its mock assessment scores.
          </p>
        </div>
        <select
          className="select"
          id="radarType"
          aria-label="Select capability category"
          value={radarType}
          onChange={(event) => setRadarType(event.target.value)}
        >
          {RADAR_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>

      <div className="radar-layout">
        <section className="card radar-chart-card">
          <div className="section-head" style={{ margin: '0 0 8px' }}>
            <h2>{radarType}</h2>
            <span className="tag available">Mock assessment</span>
          </div>

          <svg
            className="radar-chart"
            viewBox="0 0 520 390"
            role="img"
            aria-label="Radar chart showing illustrative capability readiness scores"
          >
            {[0.25, 0.5, 0.75, 1].map((scale) => {
              const ringPoints = RADAR_DIMENSIONS.map((_, idx) =>
                getPoint(cx, cy, r * scale, idx, n).join(','),
              ).join(' ');
              return (
                <polygon
                  key={scale}
                  points={ringPoints}
                  fill="none"
                  stroke="#e5e8ee"
                  strokeWidth="1"
                />
              );
            })}

            {RADAR_DIMENSIONS.map((dimension, idx) => {
              const [x, y] = getPoint(cx, cy, r, idx, n);
              const [lx, ly] = getPoint(cx, cy, r + 28, idx, n);
              return (
                <g key={dimension}>
                  <line x1={cx} y1={cy} x2={x} y2={y} stroke="#e5e8ee" />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize="12"
                    fill="#657084"
                  >
                    {dimension}
                  </text>
                </g>
              );
            })}

            <polygon
              points={scorePoints}
              fill="#d71920"
              fillOpacity="0.15"
              stroke="#d71920"
              strokeWidth="2.5"
            />

            {values.map((val, idx) => {
              const [x, y] = getPoint(cx, cy, (r * val) / 100, idx, n);
              return (
                <circle
                  key={RADAR_DIMENSIONS[idx]}
                  cx={x}
                  cy={y}
                  r="4"
                  fill="#d71920"
                  stroke="#fff"
                  strokeWidth="1.5"
                />
              );
            })}
          </svg>

          <div className="radar-legend">
            <span className="radar-dot" />
            <span className="muted small">Illustrative readiness score</span>
          </div>
        </section>

        <section className="card">
          <h2>Assessment dimensions</h2>
          <p className="muted small">
            Scores are sample values to demonstrate the Radar experience.
          </p>
          <div>
            {RADAR_DIMENSIONS.map((dimension, idx) => (
              <div key={dimension} className="score-row">
                <span>{dimension}</span>
                <strong>{values[idx]}/100</strong>
              </div>
            ))}
          </div>
          <div className="mock-note" style={{ marginTop: 16 }}>
            <strong>Mock data:</strong> These scores are not calculated from live systems
            and do not represent an approved governance or evaluation methodology.
          </div>
        </section>
      </div>
    </>
  );
}
