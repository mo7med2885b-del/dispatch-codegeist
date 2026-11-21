import React, { useMemo, useState } from 'react';

const NODE_W = 210;
const NODE_H = 84;
const GAP_X = 28;
const GAP_Y = 56;

/** Lay the tree out top-down: leaves get their own column, parents sit centred above. */
function layout(nodes) {
  const children = {};
  nodes.forEach((n) => { if (n.parentId) (children[n.parentId] = children[n.parentId] || []).push(n); });
  const pos = {};
  let nextX = 0;
  const place = (n, depth) => {
    const kids = children[n.id] || [];
    if (!kids.length) {
      pos[n.id] = { x: nextX, y: depth * (NODE_H + GAP_Y) };
      nextX += NODE_W + GAP_X;
    } else {
      kids.forEach((k) => place(k, depth + 1));
      const xs = kids.map((k) => pos[k.id].x);
      pos[n.id] = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: depth * (NODE_H + GAP_Y) };
    }
  };
  const root = nodes.find((n) => !n.parentId);
  if (root) place(root, 0);
  const width = Math.max(nextX - GAP_X, NODE_W) + 16;
  const height = Math.max(...Object.values(pos).map((p) => p.y)) + NODE_H + 16;
  return { pos, width, height };
}

/** The what-if tree: each node is a scenario solved by the engine. */
export function TreeCanvas({ nodes, selectedId, onSelect }) {
  const { pos, width, height } = useMemo(() => layout(nodes), [nodes]);
  return (
    <div className="tree-scroll">
      <svg width={width} height={height} role="img" aria-label="What-if scenario tree">
        <g transform="translate(8,8)">
          {nodes.filter((n) => n.parentId && pos[n.parentId]).map((n) => {
            const a = pos[n.parentId];
            const b = pos[n.id];
            const x1 = a.x + NODE_W / 2, y1 = a.y + NODE_H, x2 = b.x + NODE_W / 2, y2 = b.y;
            const my = (y1 + y2) / 2;
            return <path key={`e-${n.id}`} className="tree-edge" d={`M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`} />;
          })}
          {nodes.map((n) => {
            const p = pos[n.id];
            if (!p) return null;
            const m = n.metrics;
            const label = n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label;
            return (
              <g key={n.id} className={`tree-node ${n.id === selectedId ? 'selected' : ''}`} transform={`translate(${p.x},${p.y})`} onClick={() => onSelect(n.id)}>
                <rect width={NODE_W} height={NODE_H} rx={8} />
                <text x={12} y={22} className="t-title">{label}</text>
                {n.createdBy === 'rovo' && <text x={NODE_W - 12} y={22} textAnchor="end" className="t-ai">ROVO</text>}
                <text x={12} y={44}>
                  <tspan className="t-sub">Late </tspan>
                  <tspan className={m.before.late ? 't-bad' : 't-good'}>{m.before.late}</tspan>
                  <tspan className="t-sub"> → </tspan>
                  <tspan className={m.after.late ? 't-bad' : 't-good'}>{m.after.late}</tspan>
                  <tspan className="t-sub">   Moved </tspan>
                  <tspan>{m.after.moved}</tspan>
                </text>
                <text x={12} y={66} className="t-sub">
                  {m.after.criticalLate ? `${m.after.criticalLate} critical still late` : 'Critical jobs covered'}
                  {n.flags.length ? ` · ${n.flags.length} warning${n.flags.length > 1 ? 's' : ''}` : ''}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

/** All scenarios side by side, best one marked. Click a row to select it. */
export function CompareTable({ nodes, selectedId, onSelect }) {
  if (nodes.length < 2) return null;
  const score = (n) => n.metrics.after.criticalLate * 1e6 + n.metrics.after.late * 1e3 + n.metrics.after.unassigned * 10 + n.metrics.after.moved;
  const best = nodes.slice(1).reduce((b, n) => (!b || score(n) < score(b) ? n : b), null);
  return (
    <div className="card">
      <h3>Compare scenarios</h3>
      <table className="grid">
        <thead><tr><th>Scenario</th><th>Changes</th><th>Late jobs</th><th>Critical late</th><th>Uncovered</th><th>Jobs moved</th><th>Overtime</th><th>Warnings</th></tr></thead>
        <tbody>
          {nodes.map((n) => (
            <tr key={n.id} className={`clickable ${n.id === selectedId ? 'row-selected' : ''}`} onClick={() => onSelect(n.id)}>
              <td><strong>{'— '.repeat(n.depth)}{n.label}</strong>{best && n.id === best.id && <span className="lozenge ok" style={{ marginLeft: 6 }}>best</span>}{n.createdBy === 'rovo' && <span className="lozenge ai" style={{ marginLeft: 6 }}>Rovo</span>}</td>
              <td className="muted">{n.ruleLabels.join(', ') || '-'}</td>
              <td><span className={n.metrics.after.late ? 'bad' : 'good'}>{n.metrics.after.late}</span></td>
              <td><span className={n.metrics.after.criticalLate ? 'bad' : 'good'}>{n.metrics.after.criticalLate}</span></td>
              <td>{n.metrics.after.unassigned}</td>
              <td>{n.metrics.after.moved}</td>
              <td>{n.metrics.after.overtimeHours}h</td>
              <td>{n.flags.length || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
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
      <select value={type} onChange={(e) => setType(e.target.value)}>
        <option value="techOut">A technician is out</option>
        <option value="machineDown">A machine fails</option>
        <option value="techAvoidLocation">A technician can't go to a building</option>
        <option value="techMaxJobs">Limit a technician's jobs</option>
      </select>
      {type !== 'machineDown' && (
        <select value={techId} onChange={(e) => setTechId(e.target.value)}>
          {state.technicians.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
      {type === 'machineDown' && (
        <select value={machineId} onChange={(e) => setMachineId(e.target.value)}>
          {state.machines.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.location})</option>)}
        </select>
      )}
      {type === 'techAvoidLocation' && (
        <select value={location} onChange={(e) => setLocation(e.target.value)}>
          {locations.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      )}
      {type === 'techMaxJobs' && <input type="number" min={0} max={20} value={max} onChange={(e) => setMax(e.target.value)} />}
      <input placeholder="Name (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
      <button className="btn" onClick={submit} disabled={busy}>Add what-if branch</button>
    </div>
  );
}
