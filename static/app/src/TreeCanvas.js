import React, { useEffect, useMemo, useRef, useState } from 'react';
import { bestNode, verdictOf, verdictText, pathIds, isAi, isStress, prefersReducedMotion } from './TreeCommon';
import { EngineProof } from './TreeStats';

// Sizes are in SVG units. The svg scales to the card width (viewBox), so these are relative.
const R = 30; // circle radius
const COL = 124; // width of one leaf column
const ROW = 178; // distance between levels
const PAD_X = 16;
const TOP = 52; // room above the first circle for the ring and tags
const LINE = 14; // caption line height

/** Break a label into at most `maxLines` lines of about `max` characters. */
function wrapLabel(text, max = 17, maxLines = 2) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w0 of words) {
    const w = w0.length > max ? `${w0.slice(0, max - 1)}…` : w0;
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ` ${w}`;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    const last = kept[maxLines - 1];
    kept[maxLines - 1] = `${last.length > max - 1 ? last.slice(0, max - 1) : last}…`;
    return kept;
  }
  return lines.length ? lines : [''];
}

/** What is written under a circle: label lines, then a verdict line, then a "moved" line. */
function captionOf(n) {
  const a = n.metrics.after;
  const labelLines = wrapLabel(n.id === 'root' ? 'Today' : n.label);
  const moved = `${a.moved} moved${n.flags && n.flags.length ? ` · ⚠ ${n.flags.length}` : ''}`;
  return { labelLines, verdict: verdictText(n), moved, lines: labelLines.length + 2 };
}

/** Top-down layout: leaves get their own column, parents sit centred above their children. */
function layout(nodes, withGhost) {
  const children = {};
  nodes.forEach((n) => { if (n.parentId) (children[n.parentId] = children[n.parentId] || []).push(n); });
  const pos = {};
  let leaf = 0;
  const place = (n, depth) => {
    const kids = children[n.id] || [];
    const y = TOP + depth * ROW;
    if (!kids.length) {
      pos[n.id] = { x: PAD_X + leaf * COL + COL / 2, y, depth };
      leaf += 1;
    } else {
      kids.forEach((k) => place(k, depth + 1));
      const xs = kids.map((k) => pos[k.id].x);
      pos[n.id] = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y, depth };
    }
  };
  const root = nodes.find((n) => !n.parentId);
  if (root) place(root, 0);
  const maxY = Math.max(TOP, ...Object.values(pos).map((p) => p.y));
  const width = Math.max(leaf, 1) * COL + PAD_X * 2;
  const height = maxY + (withGhost ? ROW : 0) + R + 18 + 4 * LINE + 12;
  return { pos, width, height };
}

/** Jump to the "Add a what-if" form (used by the empty state). */
function focusAddForm() {
  const el = document.getElementById('whatif-type');
  if (!el) return;
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
}

function Crown() {
  return (
    <g className="t-crown" transform="translate(-23,-24)" aria-hidden="true">
      <circle r="11" />
      <path d="M-6.5 4.5 L-7.5 -3.5 L-3.5 0 L0 -5.5 L3.5 0 L7.5 -3.5 L6.5 4.5 Z" />
    </g>
  );
}

function AiTag() {
  return (
    <g className="t-tag-ai" transform="translate(23,-24)" aria-hidden="true">
      <rect x="-11" y="-8" width="22" height="16" rx="8" />
      <text y="3.5" textAnchor="middle">AI</text>
    </g>
  );
}

function StressTag() {
  return (
    <g className="t-tag-stress" transform="translate(23,-24)" aria-hidden="true">
      <circle r="11" />
      <path d="M1.5 -7 L-4.5 1.5 L-0.5 1.5 L-2 7 L4.5 -1.5 L0.5 -1.5 Z" />
    </g>
  );
}

/** The card that appears when you hover or focus a node. */
function Tip({ node, best, tip }) {
  const m = node.metrics;
  return (
    <div className={`tree-tip ${tip.below ? 'below' : 'above'}`} style={{ left: tip.left, top: tip.top }} role="tooltip">
      <div className="tree-tip-title">
        {node.id === 'root' ? 'Today' : node.label}
        {best && <span className="lozenge ok">best plan</span>}
        {isAi(node) && <span className="lozenge ai">AI</span>}
        {isStress(node) && <span className="lozenge high">stress</span>}
      </div>
      {node.ruleLabels && node.ruleLabels.length > 0 && <div className="tree-tip-sub">{node.ruleLabels.join(', ')}</div>}
      <dl className="tree-tip-grid">
        <dt>Late jobs</dt><dd><span className={m.before.late ? 'bad' : 'good'}>{m.before.late}</span> → <span className={m.after.late ? 'bad' : 'good'}>{m.after.late}</span></dd>
        <dt>Critical late</dt><dd><span className={m.before.criticalLate ? 'bad' : 'good'}>{m.before.criticalLate}</span> → <span className={m.after.criticalLate ? 'bad' : 'good'}>{m.after.criticalLate}</span></dd>
        <dt>Jobs moved</dt><dd>{m.after.moved}</dd>
        <dt>Overtime</dt><dd>{m.after.overtimeHours}h</dd>
      </dl>
      {node.flags && node.flags.length > 0 && (
        <ul className="tree-tip-flags">
          {node.flags.slice(0, 2).map((f) => <li key={f}>{f}</li>)}
          {node.flags.length > 2 && <li className="more">+{node.flags.length - 2} more</li>}
        </ul>
      )}
    </div>
  );
}

/**
 * The what-if tree. Each circle is a scenario solved by the engine:
 * ring colour = verdict, number inside = late jobs before → after the plan.
 * Props: nodes (enriched scenarios, root first), selectedId, onSelect(id).
 */
export function TreeCanvas({ nodes, selectedId, onSelect }) {
  const wrapRef = useRef(null);
  const scrollRef = useRef(null);
  const [tip, setTip] = useState(null);
  const empty = nodes.length <= 1;
  const { pos, width, height } = useMemo(() => layout(nodes, empty), [nodes, empty]);
  const best = useMemo(() => bestNode(nodes), [nodes]);
  const onPath = useMemo(() => new Set(pathIds(nodes, selectedId)), [nodes, selectedId]);
  const captions = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, captionOf(n)])), [nodes]);
  const byId = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = byId[selectedId] || nodes[0];

  // When the tree is wider than the card, keep the selected circle in view.
  useEffect(() => {
    const sc = scrollRef.current;
    const el = sc && sc.querySelector('.tree-node.selected .t-disc');
    if (!sc || !el || sc.scrollWidth <= sc.clientWidth) return;
    const s = sc.getBoundingClientRect();
    const d = el.getBoundingClientRect();
    sc.scrollTo({ left: sc.scrollLeft + (d.left + d.width / 2 - s.left) - sc.clientWidth / 2, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [selectedId, nodes.length]);

  const showTip = (id, el) => {
    const wrap = wrapRef.current;
    const disc = el && el.querySelector('.t-disc');
    const cap = el && el.querySelector('.t-cap');
    if (!wrap || !disc || !cap) return;
    const w = wrap.getBoundingClientRect();
    const d = disc.getBoundingClientRect();
    const c = cap.getBoundingClientRect();
    const below = d.top + d.height / 2 - w.top < w.height * 0.55;
    const left = Math.min(Math.max(d.left + d.width / 2 - w.left, 150), Math.max(150, w.width - 150));
    setTip({ id, left, top: below ? c.bottom - w.top + 4 : d.top - w.top - 10, below });
  };

  const rootPos = pos[(nodes[0] || {}).id];
  const edges = nodes.filter((n) => n.parentId && pos[n.parentId] && pos[n.id]);

  return (
    <div className="card tree-card">
      <div className="tree-head">
        <div>
          <h3>What-if tree</h3>
          <div className="muted">Each circle is a plan solved by the engine. Pick one to see it; only the one you choose is applied in Jira.</div>
        </div>
      </div>
      <EngineProof node={selectedNode} />
      <div className="tree-wrap" ref={wrapRef} onMouseLeave={() => setTip(null)}>
        <div className="tree-scroll" ref={scrollRef} onScroll={() => setTip(null)}>
          <svg className="tree-svg" viewBox={`0 0 ${width} ${height}`} style={{ minWidth: Math.min(width, Math.round(width * 0.72)), maxWidth: width }} role="group" aria-label="What-if scenario tree">
            {edges.map((n) => {
              const a = pos[n.parentId];
              const b = pos[n.id];
              const y1 = a.y + R + 18 + (captions[n.parentId].lines - 1) * LINE + 10;
              const y2 = b.y - R - 9;
              const my = (y1 + y2) / 2;
              const d = `M${a.x},${y1} C${a.x},${my} ${b.x},${my} ${b.x},${y2}`;
              const delay = `${Math.max(0, (b.depth - 1) * 0.35)}s`;
              return (
                <g key={`e-${n.id}`}>
                  <path className="tree-edge" d={d} pathLength="1" style={{ animationDelay: delay }} />
                  {onPath.has(n.id) && <path className="tree-flow" d={d} pathLength="1" style={{ animationDelay: `${b.depth * 0.35 + 0.4}s` }} />}
                </g>
              );
            })}
            {empty && rootPos && (
              <g aria-hidden="true">
                <path className="tree-edge ghost" d={`M${rootPos.x},${rootPos.y + R + 18 + (captions[nodes[0].id].lines - 1) * LINE + 10} L${rootPos.x},${rootPos.y + ROW - R - 9}`} />
              </g>
            )}
            {nodes.map((n, idx) => {
              const p = pos[n.id];
              if (!p) return null;
              const m = n.metrics;
              const v = verdictOf(n);
              const cap = captions[n.id];
              const sel = n.id === selectedId;
              const isBest = !!best && best.id === n.id;
              const ai = isAi(n);
              const stress = isStress(n);
              const label = [
                n.id === 'root' ? 'Today' : n.label,
                cap.verdict,
                `late jobs ${m.before.late} to ${m.after.late}`,
                `${m.after.moved} moved`,
                n.flags && n.flags.length ? `${n.flags.length} warning${n.flags.length === 1 ? '' : 's'}` : null,
                isBest ? 'best plan' : null,
                ai ? 'created by Rovo' : null,
                stress ? 'stress test' : null,
                sel ? 'selected' : null,
              ].filter(Boolean).join(', ');
              const select = () => onSelect(n.id);
              return (
                <g key={n.id} transform={`translate(${p.x},${p.y})`}>
                  <g className="tree-pop" style={{ animationDelay: `${p.depth * 0.35 + 0.3 + (idx % 3) * 0.06}s` }}>
                    <g
                      className={`tree-node v-${v} ${sel ? 'selected' : ''}`}
                      role="button"
                      tabIndex={0}
                      aria-label={label}
                      aria-pressed={sel}
                      onClick={select}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } }}
                      onMouseEnter={(e) => showTip(n.id, e.currentTarget)}
                      onFocus={(e) => showTip(n.id, e.currentTarget)}
                      onBlur={() => setTip(null)}
                    >
                      <rect className="t-hit" x={-COL / 2 + 6} y={-R - 8} width={COL - 12} height={R * 2 + 16 + 18 + cap.lines * LINE} rx="10" />
                      {sel && <circle className="t-halo" r={R + 10} />}
                      {ai && <circle className="t-ai-ring" r={R + 7} />}
                      <g className="t-disc">
                        <circle className="t-fill" r={R} />
                        <circle className="t-ring" r={R} />
                        <text className="t-num" y="2" textAnchor="middle">
                          <tspan className={m.before.late ? 't-bad' : 't-good'}>{m.before.late}</tspan>
                          <tspan className="t-arrow">→</tspan>
                          <tspan className={m.after.late ? 't-bad' : 't-good'}>{m.after.late}</tspan>
                        </text>
                        <text className="t-numcap" y="15" textAnchor="middle">late</text>
                      </g>
                      {isBest && <Crown />}
                      {ai && <AiTag />}
                      {stress && <StressTag />}
                      <g className="t-cap">
                        {cap.labelLines.map((l, i) => <text key={i} className="t-title" y={R + 18 + i * LINE} textAnchor="middle">{l}</text>)}
                        <text className={`t-verdict ${v}`} y={R + 18 + cap.labelLines.length * LINE} textAnchor="middle">{cap.verdict}</text>
                        <text className="t-sub" y={R + 18 + (cap.labelLines.length + 1) * LINE} textAnchor="middle">{cap.moved}</text>
                      </g>
                      <circle className="t-focus" r={R + 13} />
                    </g>
                  </g>
                </g>
              );
            })}
            {empty && rootPos && (
              <g transform={`translate(${rootPos.x},${rootPos.y + ROW})`}>
                <g className="tree-pop" style={{ animationDelay: '0.6s' }}>
                  <g className="tree-ghost" role="button" tabIndex={0} aria-label="Add your first what-if" onClick={focusAddForm} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusAddForm(); } }}>
                    <circle r={R} />
                    <path d="M-9 0 H9 M0 -9 V9" />
                    <text y={R + 18} textAnchor="middle">Your first what-if</text>
                  </g>
                </g>
              </g>
            )}
          </svg>
        </div>
        {tip && byId[tip.id] && <Tip node={byId[tip.id]} best={!!best && best.id === tip.id} tip={tip} />}
      </div>
      {empty && (
        <div className="tree-empty">
          <strong>No what-ifs yet.</strong>
          <span>Try "a technician is out" or "a machine fails". The engine solves each one in an instant and shows the result here.</span>
          <button className="btn primary" onClick={focusAddForm}>Add your first what-if</button>
        </div>
      )}
      <div className="tree-legend" aria-label="Legend">
        <span><i className="lg-ring good" />all on time</span>
        <span><i className="lg-ring warn" />some late</span>
        <span><i className="lg-ring bad" />critical still late</span>
        <span><i className="lg-ai">AI</i>made by Rovo</span>
        <span><i className="lg-stress">⚡</i>stress test</span>
        <span><i className="lg-crown">♛</i>best plan</span>
        <span className="muted">Number inside: late jobs before → after.</span>
      </div>
    </div>
  );
}
