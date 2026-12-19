import React, { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './TreeCommon';
import { OptionsInfo } from './Info';
import './stress.css';

const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many || `${one}s`}`;
const VERDICT_WORD = { safe: 'safe', watch: 'watch', danger: 'danger' };

/** "0.72 s" under a second, "3.4 s" above. */
export const fmtSeconds = (ms) => (ms < 1000 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`);

/** First name only: the tile shows who is out. */
const firstName = (name) => String(name || '?').split(/\s+/)[0];

/** "Cold Room 5" -> "CR5", "Chiller 1" -> "Ch1". Short code for a machine tile. */
function machineCode(name) {
  const words = String(name || '?').split(/\s+/);
  const num = /^\d+$/.test(words[words.length - 1]) && words.length > 1 ? words.pop() : '';
  if (words.length === 1) return words[0].charAt(0).toUpperCase() + words[0].slice(1, 2).toLowerCase() + num;
  return words.map((w) => w.charAt(0).toUpperCase()).join('') + num;
}

/** What stays late in the best plan, in plain words. */
export function staysLateText(r) {
  const a = r.metrics.after;
  const parts = [];
  if (a.criticalLate) parts.push(`${plural(a.criticalLate, 'critical job')} still late even with the best plan`);
  else if (a.late) parts.push(`${plural(a.late, 'job')} still late even with the best plan`);
  if (a.unassigned) parts.push(`${plural(a.unassigned, 'job')} with nobody to do ${a.unassigned === 1 ? 'it' : 'them'}`);
  if (!parts.length) parts.push(`all jobs on time, but ${plural(r.movedCount, 'job')} must move`);
  return parts.join(', ');
}

/** A number that counts up toward its target (jumps if the visitor wants less motion). */
function useSmooth(target, ms = 450) {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    if (prefersReducedMotion() || target < current.current) { current.current = target; setValue(target); return undefined; }
    const from = current.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const v = Math.round(from + (target - from) * k);
      current.current = v;
      setValue(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

/** Re-render every frame while `on` (for the live elapsed time). */
function useFrames(on) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    let raf = 0;
    const loop = () => { set((x) => x + 1); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on]);
}

/** Small radar icon. */
function RadarIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" opacity="0.5" /><circle cx="12" cy="12" r="4.5" opacity="0.8" /><path d="M12 12l6-6" /><circle cx="12" cy="12" r="1.3" fill="currentColor" />
    </svg>
  );
}

/** One tile of the heat map. */
const Tile = React.memo(function Tile({ s, label, result, selected, onOpen }) {
  const v = result ? result.verdict : 'pending';
  const crit = result ? result.metrics.after.criticalLate : 0;
  const aria = result
    ? `${s.label}: ${VERDICT_WORD[v]}. ${plural(crit, 'critical job')} late, ${plural(result.metrics.after.late, 'job')} late, ${plural(result.movedCount, 'job')} moved, ${plural(result.optionsChecked, 'option')} checked.`
    : `${s.label}: not run yet.`;
  return (
    <button
      type="button"
      className={`sx-tile ${v} ${selected ? 'sel' : ''}`}
      disabled={!result}
      aria-label={aria}
      aria-haspopup="dialog"
      aria-expanded={selected}
      title={result ? `${s.label}: ${VERDICT_WORD[v]}` : s.label}
      onClick={(e) => onOpen(s.id, e.currentTarget)}
    >
      <span className="sx-tile-label" aria-hidden="true">{label}</span>
      {crit > 0 && <span className="sx-tile-badge" aria-hidden="true">{crit}</span>}
    </button>
  );
});

/** Details of one scenario, with the "Add as what-if" button. */
function Detail({ result, api, pos, onClose }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.focus(); }, [result.id]);
  const m = result.metrics;
  const flags = (result.flags || []).slice(0, 2).map((f) => (typeof f === 'string' ? f : f.text || f.message || ''));
  return (
    <div
      className="sx-pop"
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label={`Details: ${result.label}`}
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
    >
      <div className="sx-pop-head">
        <span className={`sx-dot ${result.verdict}`} aria-hidden="true" />
        <strong>{result.label}</strong>
        <span className="spacer" />
        <button type="button" className="sx-x" onClick={onClose} aria-label="Close details">✕</button>
      </div>
      <div className={`sx-pop-verdict ${result.verdict}`}>{staysLateText(result)}</div>
      <table className="sx-pop-table">
        <tbody>
          <tr><th>Late jobs</th><td>{m.before.late} → <strong>{m.after.late}</strong></td></tr>
          <tr><th>Critical late</th><td>{m.before.criticalLate} → <strong>{m.after.criticalLate}</strong></td></tr>
          <tr><th>Jobs moved</th><td><strong>{result.movedCount}</strong></td></tr>
          <tr><th>Options checked</th><td><strong>{result.optionsChecked.toLocaleString('en-US')}</strong></td></tr>
        </tbody>
      </table>
      {flags.length > 0 && <ul className="sx-pop-flags">{flags.map((f) => <li key={f}>{f}</li>)}</ul>}
      <AddButton result={result} api={api} />
    </div>
  );
}

/** "Add as what-if" with its states: ready, adding, already in the tree, tree full. */
function AddButton({ result, api, compact }) {
  const [busy, setBusy] = useState(false);
  const branch = api.branchFor(result);
  if (branch) {
    return (
      <div className="sx-add done">
        <span aria-hidden="true">✓</span> In the tree
        <button type="button" className="sx-link" onClick={() => api.show(branch.id)}>show</button>
      </div>
    );
  }
  if (api.rootFull) {
    return (
      <div className="sx-add full" role="status">
        <span>Today already has {api.maxChildren} what-if branches (the limit).</span>
        <button type="button" className="sx-link" onClick={api.openCompare}>Open Compare</button>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={`sx-btn ${compact ? 'small' : ''}`}
      disabled={busy}
      onClick={async () => { setBusy(true); try { await api.add(result); } finally { setBusy(false); } }}
    >
      {busy ? 'Adding…' : 'Add as what-if'}
    </button>
  );
}

/** Heat map row: one tile per scenario. Machines are grouped by customer site with a small gap. */
function HeatRow({ title, hint, items, results, selectedId, onOpen }) {
  let lastGroup = null;
  return (
    <div className="sx-row">
      <div className="sx-row-title"><strong>{title}</strong><span>{hint}</span></div>
      <div className="sx-tiles" role="group" aria-label={title}>
        {items.map((it) => {
          const gap = it.group !== undefined && lastGroup !== null && it.group !== lastGroup;
          lastGroup = it.group !== undefined ? it.group : lastGroup;
          return (
            <React.Fragment key={it.s.id}>
              {gap && <span className="sx-gap" aria-hidden="true" />}
              <Tile s={it.s} label={it.label} result={results[it.s.id]} selected={selectedId === it.s.id} onOpen={onOpen} />
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

/** The mission-control card: big button, live counters, heat map, summary, danger zone. */
export function StressPanel({ stress, dataset, api }) {
  const { run, scenarios, start, stale } = stress;
  const running = !!run && run.status === 'running';
  const done = !!run && run.status === 'done';
  const results = run ? run.results : {};
  const [open, setOpen] = useState(null); // { id, left, top }
  const [expanded, setExpanded] = useState(true); // after a run the card folds into a short summary
  const mapRef = useRef(null);
  const openerRef = useRef(null);
  useFrames(running);

  const options = useSmooth(run ? run.options : 0);
  const elapsed = run ? (running ? performance.now() - run.t0 : run.ms) : 0;
  const total = run ? run.total : scenarios.length;
  const doneCount = run ? run.done : 0;
  const counts = { safe: 0, watch: 0, danger: 0 };
  Object.values(results).forEach((r) => { counts[r.verdict] += 1; });

  // Close the details when a new run starts or the data is replaced.
  useEffect(() => { if (running) setOpen(null); }, [running]);
  // Open while it runs (the heat map lights up tile by tile), folded when it is done.
  useEffect(() => { if (running) setExpanded(true); else if (done) setExpanded(false); }, [running, done]);

  const techs = scenarios.filter((s) => s.kind === 'techOut');
  const machines = scenarios.filter((s) => s.kind === 'machineDown');
  const techById = Object.fromEntries(dataset.technicians.map((t) => [t.id, t]));
  const machById = Object.fromEntries(dataset.machines.map((m) => [m.id, m]));
  const techItems = techs.map((s) => ({ s, label: firstName((techById[s.rules[0].techId] || {}).name) }));
  const machItems = machines.map((s) => {
    const m = machById[s.rules[0].machineId] || {};
    return { s, label: machineCode(m.name), group: m.location };
  });

  // A stable handler, so tiles that did not change are not re-drawn on every result.
  const openTileRef = useRef(null);
  const openTileStable = useRef((id, el) => openTileRef.current(id, el)).current;
  const openTile = (id, el) => {
    if (open && open.id === id) { setOpen(null); return; }
    openerRef.current = el;
    const wrap = mapRef.current.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    const width = 300;
    const left = Math.max(0, Math.min(wrap.width - width, t.left - wrap.left + t.width / 2 - width / 2));
    setOpen({ id, left, top: t.bottom - wrap.top + 8 });
  };
  openTileRef.current = openTile;
  const close = () => { setOpen(null); if (openerRef.current) openerRef.current.focus(); };
  const openResult = open ? results[open.id] : null;

  const sum = done ? run.summary : null;
  const worst = sum ? sum.worst.filter((r) => r.verdict !== 'safe') : [];
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  const folded = !run || (done && !expanded);
  const perFailure = sum && sum.scenarios ? Math.round(sum.totalOptionsChecked / sum.scenarios) : 0;
  const worstOne = worst.length ? worst[0] : null;

  return (
    <section className="sx" aria-label="Stress test">
      <div className="sx-head">
        <div className="sx-title">
          <span className="sx-icon"><RadarIcon /></span>
          <div>
            <h2>Stress test</h2>
            <p>Plain code re-plans the whole day for every failure, one at a time, with every rule respected.</p>
          </div>
        </div>
        <div className="sx-counters" aria-live="off">
          <div className="sx-counter big"><span className="sx-num">{options.toLocaleString('en-US')}</span><span className="sx-cap">options checked<OptionsInfo /></span></div>
          <div className="sx-counter"><span className="sx-num">{doneCount}<small> / {total}</small></span><span className="sx-cap">scenarios</span></div>
          <div className="sx-counter"><span className="sx-num">{run ? fmtSeconds(elapsed) : '–'}</span><span className="sx-cap">elapsed</span></div>
        </div>
        <button type="button" className={`sx-run ${run ? '' : 'idle'}`} onClick={start} disabled={running || !scenarios.length}>
          {running ? 'Running…' : done ? 'Run it again' : 'Run stress test: break everything, one at a time'}
        </button>
      </div>
      {!folded && <div className="sx-progress" role="progressbar" aria-label="Scenarios done" aria-valuemin={0} aria-valuemax={total} aria-valuenow={doneCount}><i style={{ width: `${pct}%` }} /></div>}

      {!folded && <div className="sx-map" ref={mapRef}>
        <HeatRow title="If this person is out" hint={`${techs.length} people`} items={techItems} results={results} selectedId={open && open.id} onOpen={openTileStable} />
        <HeatRow title="If this machine fails" hint={`${machines.length} machines, grouped by customer site`} items={machItems} results={results} selectedId={open && open.id} onOpen={openTileStable} />
        {openResult && <Detail result={openResult} api={api} pos={open} onClose={close} />}
      </div>}

      {!folded && <div className="sx-legend" aria-label="Legend">
        <span><i className="sx-sw safe" />Safe <b>{counts.safe}</b></span>
        <span><i className="sx-sw watch" />Watch <b>{counts.watch}</b></span>
        <span><i className="sx-sw danger" />Danger <b>{counts.danger}</b></span>
        <span><i className="sx-sw pending" />Not run <b>{Math.max(0, total - doneCount)}</b></span>
        <span className="sx-rules">Safe: all jobs on time. Watch: a job is late or many jobs move. Danger: a critical job is late or has nobody. The number on a red tile is the critical jobs still late.</span>
      </div>}

      {stale && <div className="sx-stale" role="status">The data or today's plan changed since this run. <button type="button" className="sx-link" onClick={start}>Run again</button></div>}

      {sum && (
        <div className="sx-result">
          <p className="sx-summary" role="status">
            <strong>{plural(sum.scenarios, 'failure')} simulated</strong>, {sum.totalOptionsChecked.toLocaleString('en-US')} options checked<OptionsInfo /> in {fmtSeconds(run.ms)} (about {perFailure.toLocaleString('en-US')} per failure):
            {' '}<span className="t safe">{sum.safe} safe</span>, <span className="t watch">{sum.watch} watch</span>, <span className="t danger">{sum.danger} danger</span>
          </p>
          <p className="sx-note">Each failure is planned again from scratch with the same engine and rules. The stress test skips the verification pass; the plan on the Plan tab is the one that is verified.</p>
          {folded && worstOne && <p className="sx-worstline"><strong>Worst:</strong> {worstOne.label}, {staysLateText(worstOne)}.</p>}
          {folded && !worstOne && <p className="sx-allgood">Every failure can be absorbed: no critical job ends up late.</p>}
          <div className="sx-actions"><button type="button" className="sx-btn" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide details' : 'Show details and heat map'}</button></div>
          {!folded && (worst.length > 0 ? (
            <>
              <h3 className="sx-zone">{sum.danger > 0 ? 'Danger zone' : 'Watch list'}<span>the worst failures, even with the best plan</span></h3>
              <ol className="sx-worst">
                {worst.map((r, i) => (
                  <li key={r.id} className={r.verdict}>
                    <span className="sx-rank" aria-hidden="true">{i + 1}</span>
                    <div className="sx-worst-body">
                      <strong>{r.label}</strong>
                      <span>{staysLateText(r)}</span>
                      <small>{plural(r.movedCount, 'job')} moved</small>
                    </div>
                    <AddButton result={r} api={api} compact />
                  </li>
                ))}
              </ol>
            </>
          ) : <p className="sx-allgood">Every failure can be absorbed: no critical job ends up late.</p>)}
        </div>
      )}
    </section>
  );
}
