import React, { useState } from 'react';
import { bestNode, verdictOf, isAi, isStress } from './TreeCommon';
import { OptionsInfo } from './Info';
import { certificateOf } from './model';

// The tree drawing lives in TreeCanvas.js. It is exported from here so other files keep one import.
export { TreeCanvas } from './TreeCanvas';

/** All scenarios side by side, best one marked. Click a row (or press Enter on it) to select it. */
export function CompareTable({ nodes, selectedId, onSelect }) {
  if (nodes.length < 2) return null;
  const best = bestNode(nodes);
  return (
    <div className="card">
      <h3>Compare scenarios</h3>
      <div className="muted" style={{ marginBottom: 8 }}>Each row is the best overall plan the engine found for that scenario.</div>
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th>Scenario</th><th>Changes</th><th>Late jobs</th><th>Critical late</th><th>Uncovered</th><th>Jobs moved</th><th>Overtime</th><th>Warnings</th><th>Options<OptionsInfo /></th><th title="The engine checked that no single move or swap makes the plan better">Verified</th></tr></thead>
          <tbody>
            {nodes.map((n) => (
              <tr
                key={n.id}
                className={`clickable ${n.id === selectedId ? 'row-selected' : ''}`}
                tabIndex={0}
                aria-selected={n.id === selectedId}
                onClick={() => onSelect(n.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n.id); } }}
              >
                <td>
                  <span className={`dot-verdict ${verdictOf(n)}`} aria-hidden="true" />
                  <strong>{'— '.repeat(n.depth)}{n.label}</strong>
                  {best && n.id === best.id && <span className="lozenge ok" style={{ marginLeft: 6 }}>♛ best what-if</span>}
                  {isAi(n) && <span className="lozenge ai" style={{ marginLeft: 6 }}>AI</span>}
                  {isStress(n) && <span className="lozenge high" style={{ marginLeft: 6 }}>⚡ stress</span>}
                </td>
                <td className="muted">{n.ruleLabels.join(', ') || '-'}</td>
                <td><span className={n.metrics.after.late ? 'bad' : 'good'}>{n.metrics.after.late}</span></td>
                <td><span className={n.metrics.after.criticalLate ? 'bad' : 'good'}>{n.metrics.after.criticalLate}</span></td>
                <td>{n.metrics.after.unassigned}</td>
                <td>{n.metrics.after.moved}</td>
                <td>{n.metrics.after.overtimeHours}h</td>
                <td>{n.flags.length || '-'}</td>
                <td>{n.stats && typeof n.stats.optionsChecked === 'number' ? n.stats.optionsChecked.toLocaleString('en-US') : '-'}</td>
                <VerifiedCell stats={n.stats} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** ✓ when the engine checked that no single move or swap makes the plan better, otherwise a dash with the reason. */
function VerifiedCell({ stats }) {
  const c = certificateOf(stats);
  if (c.kind === 'verified') return <td><span className="good" title={`No single move or swap makes the plan better (${c.checks.toLocaleString('en-US')} checks)`}>✓</span></td>;
  const why = c.kind === 'repair' ? 'Repair mode: not fully verified' : c.kind === 'toobig' ? 'Site too big to verify' : 'Not verified';
  return <td><span className="muted" title={why}>–</span></td>;
}

/** Form to add a structured what-if under the selected scenario. */
export function AddWhatIf({ state, parent, onCreate, busy }) {
  const [type, setType] = useState('techOut');
  const [techId, setTechId] = useState(state.technicians[0].id);
  const [machineId, setMachineId] = useState(state.machines[0].id);
  const locations = [...new Set(state.machines.map((m) => m.location))];
  const [location, setLocation] = useState(locations[0]);
  const [max, setMax] = useState(3);
  const [label, setLabel] = useState('');

  const childCount = state.nodes.filter((n) => n.parentId === parent.id).length;
  const blocked = parent.depth >= state.limits.maxDepth ? `This tree goes ${state.limits.maxDepth} levels deep. Branch from a higher scenario.`
    : childCount >= state.limits.maxChildren ? `"${parent.label}" already has ${state.limits.maxChildren} branches.` : null;

  const submit = () => {
    const rule = type === 'techOut' ? { type, techId }
      : type === 'machineDown' ? { type, machineId }
        : type === 'techAvoidLocation' ? { type, techId, location }
          : { type, techId, max: Number(max) };
    onCreate({ parentId: parent.id, label: label.trim() || undefined, rules: [rule] });
    setLabel('');
  };

  if (blocked) return <p className="muted">{blocked}</p>;
  return (
    <div className="form">
      <div className="muted">Branches from <strong>{parent.id === 'root' ? 'Today' : parent.label}</strong> ({childCount} of {state.limits.maxChildren} branches used).</div>
      <label className="field">
        <span>What happens?</span>
        <select id="whatif-type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="techOut">A technician is out</option>
          <option value="machineDown">A machine fails</option>
          <option value="techAvoidLocation">A technician can't go to a site</option>
          <option value="techMaxJobs">Limit a technician's jobs</option>
        </select>
      </label>
      {type !== 'machineDown' && (
        <label className="field">
          <span>Who?</span>
          <select value={techId} onChange={(e) => setTechId(e.target.value)}>
            {state.technicians.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      )}
      {type === 'machineDown' && (
        <label className="field">
          <span>Which machine?</span>
          <select value={machineId} onChange={(e) => setMachineId(e.target.value)}>
            {state.machines.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.location})</option>)}
          </select>
        </label>
      )}
      {type === 'techAvoidLocation' && (
        <label className="field">
          <span>Which site?</span>
          <select value={location} onChange={(e) => setLocation(e.target.value)}>
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
      )}
      {type === 'techMaxJobs' && (
        <label className="field">
          <span>Most jobs</span>
          <input type="number" min={0} max={20} value={max} onChange={(e) => setMax(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>Name (optional)</span>
        <input placeholder="e.g. Emma sick day" value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <button className="btn primary" onClick={submit} disabled={busy}>{busy && <span className="spinner" />}Add what-if branch</button>
    </div>
  );
}
