import React, { useRef } from 'react';
import { OptionsInfo } from './Info';
import { goalWord, certificateOf } from './model';
import './decision.css';

const n0 = (v) => v.toLocaleString('en-US');
const hours = (h) => `${Math.round(h * 10) / 10}`;
/** "3 ms", "0.4 ms" or "<1 ms". */
export const fmtMs = (ms) => (ms < 1 ? '<1 ms' : ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`);

/**
 * The evidence for the choices, from the engine's own numbers: how many options were priced, whether the
 * engine's check passed for every plan, and how long it took in this browser.
 */
export function evidenceOf(comparison, ms, selectedResult) {
  const certs = comparison.options.map((o) => certificateOf(o.result.stats));
  const verified = certs.filter((c) => c.kind === 'verified').length;
  const checks = certs.reduce((sum, c) => sum + (c.checks || 0), 0);
  const first = certificateOf((selectedResult || comparison.options[0].result).stats);
  return { total: comparison.totalOptionsChecked, verified, of: certs.length, checks, skipped: first.kind, ms };
}

/**
 * The evidence for ONE plan (the one the manager is looking at and may execute): its own options count and its own check.
 * This is the same number the server writes on the Jira tickets for this plan.
 */
export function planEvidenceOf(ms, plan) {
  const c = certificateOf(plan.stats);
  const total = plan.stats && typeof plan.stats.optionsChecked === 'number' ? plan.stats.optionsChecked : 0;
  return { total, verified: c.kind === 'verified' ? 1 : 0, of: 1, checks: c.checks || 0, skipped: c.kind, ms };
}

/** The sentence after the options number: what the engine checked about the plan(s). */
export function VerifiedText({ ev, compact }) {
  if (compact && ev.verified > 0) {
    return <span className="ev-ok" title="No single move or swap makes the plan better">verified <span className="ev-tick" aria-hidden="true">✓</span> <span className="ev-soft">({n0(ev.checks)} checks)</span></span>;
  }
  if (ev.verified === ev.of) {
    return <span className="ev-ok">verified: no single move or swap makes the plan better <span className="ev-tick" aria-hidden="true">✓</span> <span className="ev-soft">({n0(ev.checks)} checks)</span></span>;
  }
  if (ev.verified > 0) {
    return <span className="ev-ok">verified for {ev.verified} of {ev.of} plans: no single move or swap makes them better <span className="ev-tick" aria-hidden="true">✓</span> <span className="ev-soft">({n0(ev.checks)} checks)</span></span>;
  }
  if (ev.skipped === 'repair') return <span className="ev-warn">repair mode: not fully verified</span>;
  if (ev.skipped === 'toobig') return <span className="ev-warn">site too big to verify</span>;
  return <span className="ev-warn">not verified</span>;
}

function Evidence({ ev }) {
  return (
    <div className="dp-evidence" role="group" aria-label="Evidence for the choices">
      <span className="ev-item"><b>{n0(ev.total)}</b> options checked across the four choices<OptionsInfo /></span>
      <i className="sep" aria-hidden="true">·</i>
      <span className="ev-item"><VerifiedText ev={ev} /></span>
      <i className="sep" aria-hidden="true">·</i>
      <span className="ev-item">solved in <b>{fmtMs(ev.ms)}</b></span>
    </div>
  );
}

function Stat({ value, unit, caption, bad, good, best }) {
  return (
    <div className={`dp-stat ${bad ? 'bad' : ''} ${good ? 'good' : ''} ${best ? 'best' : ''}`}>
      <span className="dp-num">{value}{unit ? <small>{unit}</small> : null}</span>
      <span className="dp-cap">{caption}</span>
    </div>
  );
}

function Card({ o, labelOf, selected, recommended, best, tabIndex, onPick, onKey, cardRef }) {
  const h = o.headline;
  const chips = [];
  if (h.criticalLate > 0) chips.push({ k: 'c', cls: 'bad', text: `${h.criticalLate} critical late` });
  if (h.unassigned > 0) chips.push({ k: 'u', cls: 'bad', text: `${h.unassigned} uncovered` });
  if (h.warnings > 0) chips.push({ k: 'w', cls: 'warn', text: `${h.warnings} warning${h.warnings === 1 ? '' : 's'}` });
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={tabIndex}
      ref={cardRef}
      className={`dp-card ${selected ? 'on' : ''}`}
      onClick={() => onPick(o.goal)}
      onKeyDown={onKey}
    >
      <span className="dp-card-top">
        <span className="dp-radio" aria-hidden="true" />
        <span className="dp-title">{goalWord(o.goal)}</span>
        {recommended && <span className="dp-badge">Recommended</span>}
      </span>
      <span className="dp-short">{o.short}</span>
      {o.sameAsOther ? (
        <span className="dp-same">Same plan as <strong>{labelOf(o.sameAsOther)}</strong></span>
      ) : (
        <>
          <span className="dp-stats">
            <Stat value={h.late} caption="late" bad={h.late > 0} good={h.late === 0} />
            <Stat value={h.moved} caption={`ticket${h.moved === 1 ? '' : 's'} change`} best={best.moved} />
            <Stat value={hours(h.overtimeHours)} unit=" h" caption="overtime" best={best.overtimeHours} />
          </span>
          {chips.length > 0 && <span className="dp-chips">{chips.map((c) => <span key={c.k} className={`dp-chip ${c.cls}`}>{c.text}</span>)}</span>}
          {h.moved > 0 && <span className="dp-exp">{h.experienceMatches} of {h.moved} changes go to someone who has fixed that machine before</span>}
        </>
      )}
    </button>
  );
}

/**
 * The centre of the Plan tab: the choices the engine priced, side by side, with the evidence on top.
 * Picking a card changes the whole Plan tab (numbers, timeline, changes, Execute).
 */
export default function DecisionPanel({ decision, goal, onPick }) {
  const { comparison, ms } = decision;
  const refs = useRef({});
  const labelOf = (id) => goalWord(id);
  const picked = comparison.options.find((o) => o.goal === goal) || comparison.options[0];
  const ev = evidenceOf(comparison, ms, picked.result);
  const k = comparison.keepAsIs;

  // The lowest value in a row gets a quiet "best" mark, only when the cards really differ.
  const shown = comparison.options.filter((o) => !o.sameAsOther);
  const lowest = (key) => {
    const vals = shown.map((o) => o.headline[key]);
    const min = Math.min(...vals);
    return (o) => !o.sameAsOther && vals.some((v) => v !== min) && o.headline[key] === min;
  };
  const bestMoved = lowest('moved');
  const bestOt = lowest('overtimeHours');

  const move = (e, i) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = comparison.options[(i + dir + comparison.options.length) % comparison.options.length];
    onPick(next.goal);
    const el = refs.current[next.goal];
    if (el) el.focus();
  };

  const nothing = [];
  if (k.late) nothing.push(`${k.late} late`);
  if (k.criticalLate) nothing.push(`${k.criticalLate} critical`);
  if (k.unassigned) nothing.push(`${k.unassigned} with nobody to do ${k.unassigned === 1 ? 'it' : 'them'}`);

  return (
    <section className="dp" aria-label="Choose how to plan today">
      <div className="dp-head">
        <h2>Choose how to plan today</h2>
        <span className="muted">Each choice is a plan the engine found. All of them respect every rule.</span>
      </div>
      <Evidence ev={ev} />
      <div className="dp-nothing">
        <span className="dp-nothing-tag">If nothing changes</span>
        <span>{nothing.length ? <strong>{nothing.join(', ')}</strong> : 'no late jobs'}</span>
      </div>
      <div className="dp-cards" role="radiogroup" aria-label="How to plan today">
        {comparison.options.map((o, i) => (
          <Card
            key={o.goal}
            o={o}
            labelOf={labelOf}
            selected={o.goal === picked.goal}
            recommended={o.goal === comparison.recommended}
            best={{ moved: bestMoved(o), overtimeHours: bestOt(o) }}
            tabIndex={o.goal === picked.goal ? 0 : -1}
            onPick={onPick}
            onKey={(e) => move(e, i)}
            cardRef={(el) => { refs.current[o.goal] = el; }}
          />
        ))}
      </div>
    </section>
  );
}
