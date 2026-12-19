import React, { useState } from 'react';
import { coverageGaps } from './engine/stress';
import { solve } from './engine/solver';
import { makeCopies } from './scale';
import { nextPaint } from './StressRun';
import { fmtSeconds } from './StressView';
import './stress.css';

const TYPE_LABEL = { coldroom: 'Cold room', chiller: 'Chiller', rooftop: 'Rooftop unit', ventilation: 'Ventilation', electrical: 'Electrical', controls: 'Controls' };
const typeLabel = (t) => TYPE_LABEL[t] || (t ? t.charAt(0).toUpperCase() + t.slice(1) : '?');
const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many || `${one}s`}`;

/**
 * Machine types that only one or two available technicians are certified for.
 * The engine's coverageGaps() gives the types with 0 or 1 person; we add the types with exactly 2.
 */
export function thinCoverage(dataset) {
  const engineGaps = new Map(coverageGaps(dataset).map((g) => [g.machineType, g]));
  const out = [];
  const types = [...new Set(dataset.machines.map((m) => m.type))];
  for (const type of types) {
    const techs = dataset.technicians.filter((t) => t.available !== false && (t.certs || []).includes(type));
    const machines = dataset.machines.filter((m) => m.type === type);
    if (engineGaps.has(type) || techs.length === 2) {
      out.push({
        type, techs, count: techs.length, machines: machines.length,
        critical: machines.filter((m) => m.criticality === 'critical').length,
      });
    }
  }
  return out.sort((a, b) => a.count - b.count || b.machines - a.machines || a.type.localeCompare(b.type));
}

function PersonIcons({ count, tone }) {
  const n = Math.max(count, 1);
  return (
    <svg className={`spof-icons ${tone}`} width={n * 20 + 4} height="26" viewBox={`0 0 ${n * 20 + 4} 26`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <g key={i} transform={`translate(${2 + i * 20},1)`} opacity={count === 0 ? 0.35 : 1}>
          <circle cx="9" cy="7" r="5" fill="currentColor" />
          <path d="M0 24c0-6 4-10 9-10s9 4 9 10z" fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

/** Where the company hangs on one or two people. All numbers come from the loaded data and the stress results. */
export function SpofCard({ dataset, run }) {
  const thin = thinCoverage(dataset);
  const results = run && run.results ? run.results : {};
  const ran = !!run && run.status === 'done';
  return (
    <div className="card spof">
      <h3>Single points of failure</h3>
      {thin.length === 0 && <p className="muted">Every machine type has at least 3 certified people.</p>}
      <ul className="spof-list">
        {thin.map((g) => {
          const tone = g.count <= 1 ? 'red' : 'amber';
          const names = g.techs.map((t) => t.name);
          const lead = g.count === 0 ? `Nobody is certified for ${typeLabel(g.type)}.`
            : g.count === 1 ? `Only ${names[0]} is certified for ${typeLabel(g.type)}.`
              : `Only ${g.count} people are certified for ${typeLabel(g.type)}: ${names.join(', ')}.`;
          const out = g.techs.map((t) => ({ t, r: results[`techOut:${t.id}`] })).filter((x) => x.r);
          return (
            <li key={g.type}>
              <PersonIcons count={g.count} tone={tone} />
              <div>
                <strong>{lead}</strong>
                <div className="muted">
                  {plural(g.machines, 'machine')} depend on {g.count === 1 ? 'them' : 'this skill'}{g.critical ? ` (${g.critical} critical)` : ''}.
                  {' '}{ran && out.length > 0
                    ? out.map(({ t, r }) => `If ${t.name} is out: ${plural(r.metrics.after.criticalLate, 'critical job')} still late.`).join(' ')
                    : 'If one is out, critical jobs are at risk. Run the stress test to see how many.'}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Secondary: how the engine copes with a much bigger company. Clearly synthetic. */
export function ScaleBench({ dataset, now, todayRules }) {
  const [rows, setRows] = useState([]);
  const [running, setRunning] = useState(0);
  const [error, setError] = useState(null);

  const go = async (k) => {
    setError(null);
    setRunning(k);
    await nextPaint(); // let "Solving ..." appear before the page is busy
    try {
      const big = makeCopies(dataset, k);
      const t0 = performance.now();
      const res = solve(big, todayRules, now);
      const ms = performance.now() - t0;
      setRows((r) => [...r.filter((x) => x.k !== k), { k, people: res.stats.people, jobs: res.stats.jobs, options: res.stats.optionsChecked, ms, mode: res.stats.mode }].sort((a, b) => a.k - b.k));
    } catch (e) { setError(e.message); } finally { setRunning(0); }
  };

  return (
    <div className="card bench">
      <div className="row"><h3 style={{ margin: 0 }}>How big can it get?</h3><span className="lozenge new">synthetic</span></div>
      <p className="muted" style={{ margin: '4px 0 10px' }}>Generated copies of this company, not real data. Same engine, solved once in this browser.</p>
      <div className="row">
        {[3, 8].map((k) => (
          <button key={k} type="button" className="btn" disabled={!!running} onClick={() => go(k)}>
            {running === k && <span className="spinner" />}{k}× this company <span className="muted">({dataset.technicians.length * k} people)</span>
          </button>
        ))}
      </div>
      {running > 0 && <div className="bench-busy" role="status">Solving {running}× ({(dataset.technicians.length * running).toLocaleString('en-US')} people). The page may pause for a moment…</div>}
      {error && <div className="banner error" style={{ marginTop: 8 }}>{error}</div>}
      {rows.length > 0 && (
        <table className="bench-table">
          <thead><tr><th>Size</th><th>People</th><th>Jobs</th><th>Options checked</th><th>Time</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k}>
                <td><strong>{r.k}×</strong></td>
                <td>{r.people.toLocaleString('en-US')}</td>
                <td>{r.jobs.toLocaleString('en-US')}</td>
                <td>{r.options.toLocaleString('en-US')}</td>
                <td><strong>{r.ms < 1000 ? `${Math.round(r.ms)} ms` : fmtSeconds(r.ms)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.some((r) => r.ms > 8000) && <p className="muted bench-slow">The biggest run took more than 8 s in this browser. A company this size should be solved on the server, not in the page.</p>}
      {rows.length > 0 && <p className="muted">Today's rules apply to the first copy only. Times are measured in this browser, one run each.</p>}
    </div>
  );
}
