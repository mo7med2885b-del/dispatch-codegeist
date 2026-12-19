import React, { useState } from 'react';
import { fmtTime } from './api';
import { OptionsInfo } from './Info';
import { VerifiedText, fmtMs } from './DecisionPanel';

const HOUR = 3600 * 1000;
const initials = (name) => name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();

/** Small brand mark: a route with a decision point. */
export function Logo() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
      <rect width="36" height="36" rx="8" fill="var(--c-brand)" />
      <path d="M8 26 C14 26 14 10 20 10 L28 10" stroke="var(--c-on-brand)" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M20 10 C24 10 24 26 28 26" stroke="var(--c-on-brand)" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.55" />
      <circle cx="8" cy="26" r="3" fill="var(--c-on-brand)" />
    </svg>
  );
}

/** The sentence that names the problem: who is out, which machines failed. Empty when nothing is wrong. */
export function problemSentence(rules) {
  const out = rules.filter((r) => r.type === 'techOut').length;
  const down = rules.filter((r) => r.type === 'machineDown').length;
  const parts = [];
  if (out) parts.push(`${out} technician${out === 1 ? ' is' : 's are'} out`);
  if (down) parts.push(`${down} machine${down === 1 ? ' has' : 's have'} failed`);
  return parts.length ? `${parts.join(' and ')}.` : '';
}

/** The decision brief: the problem, the plan found, the key numbers, the evidence and Execute. */
export function Hero({ plan, outNames, action, evidence, goalLabel, solveMs, onStress }) {
  const { before, after } = plan.metrics;
  const moves = plan.moves.length;
  const problem = problemSentence(plan.rules || []);
  const n = `${moves} change${moves === 1 ? '' : 's'}`;
  let answer;
  if (before.late > 0 && after.late === 0) answer = `Dispatch found a plan that gets every job back on time with ${n}.`;
  else if (after.late < before.late) answer = `Dispatch found a plan that cuts late jobs from ${before.late} to ${after.late} with ${n}.`;
  else if (moves === 0) answer = 'On track. No changes needed.';
  else answer = `Dispatch found a plan with ${n}. ${after.late} job${after.late === 1 ? '' : 's'} can't make the SLA.`;
  const context = [
    plan.scenario && plan.scenario.id !== 'root' ? `what-if: ${plan.scenario.label}` : 'Today',
    goalLabel ? `plan: ${goalLabel}` : null,
  ].filter(Boolean).join(' · ');

  const stat = (label, b, a) => (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        <span className={b > 0 ? 'bad' : 'good'}>{b}</span>
        <span className="arrow">→</span>
        <span className={a > 0 ? 'bad' : 'good'}>{a}</span>
      </div>
    </div>
  );
  return (
    <div className="hero">
      <div className="hero-text">
        <div className="hero-kicker">{context}</div>
        <h1 className="hero-headline">{problem && <span className="hero-problem">{problem} </span>}{answer}</h1>
        <div className="muted">Every rule respected: availability, certifications, site limits and job caps.</div>
        <ProofChip evidence={evidence} solveMs={solveMs} onStress={onStress} />
        {action}
      </div>
      <div className="hero-stats">
        {stat('Late jobs', before.late, after.late)}
        {stat('Critical late', before.criticalLate, after.criticalLate)}
        {stat('Uncovered', before.unassigned, after.unassigned)}
        <div className="stat"><div className="stat-label">Tickets change</div><div className="stat-value">{after.moved}</div></div>
      </div>
    </div>
  );
}
/** Technician cards: status chips, day load, Teamwork Graph context. Click opens the person panel. */
export function TeamCards({ technicians, plan, teamContext, rules, chipsFor, onOpen }) {
  const loads = Object.fromEntries(plan.techLoads.map((l) => [l.techId, l]));
  const [showAll, setShowAll] = useState(false);
  // A big team would fill the screen: by default show the busiest people, plus anyone with a
  // change set today (out, part of the day, site or job limit). "Show all" lists everyone.
  const SHOWN = 10;
  const hoursOf = (t) => (loads[t.id] ? loads[t.id].hours : 0);
  const changed = (t) => chipsFor(rules, t.id).length > 0;
  let visible = technicians;
  if (!showAll && technicians.length > SHOWN + 2) {
    const pinned = technicians.filter(changed);
    const fill = technicians.filter((t) => !changed(t)).sort((a, b) => hoursOf(b) - hoursOf(a)).slice(0, Math.max(0, SHOWN - pinned.length));
    const keep = new Set([...pinned, ...fill].map((t) => t.id));
    visible = technicians.filter((t) => keep.has(t.id));
  }
  const hidden = technicians.length - visible.length;
  return (
    <>
    <div className="team-grid">
      {visible.map((t) => {
        const chips = chipsFor(rules, t.id);
        const out = chips.some((c) => c.kind === 'out');
        const l = loads[t.id] || { jobs: 0, hours: 0, overtime: 0 };
        const pct = Math.min(100, (l.hours / 8) * 100);
        const tc = teamContext && teamContext.byTech ? teamContext.byTech[t.id] : null;
        return (
          <button key={t.id} className={`tech-card ${out ? 'out' : ''}`} onClick={() => onOpen(t.id)} title="Open to set availability, sites and job limit">
            <div className="tech-top">
              <span className="avatar">{initials(t.name)}</span>
              <div className="tech-name">
                <strong>{t.name}</strong>
                <div className="muted">{t.location}</div>
              </div>
              <span className="chev">›</span>
            </div>
            <div className="tags">
              {chips.length === 0 && <span className="status-chip in">Available</span>}
              {chips.map((c) => <span key={c.text} className={`status-chip ${c.kind}`}>{c.text}</span>)}
            </div>
            {!out && (
              <>
                <div className="bar"><div className={`bar-fill ${l.overtime > 1 ? 'over' : l.overtime > 0 ? 'near' : ''}`} style={{ width: `${pct}%` }} /></div>
                <div className="muted">{l.jobs} jobs · {l.hours}h of 8h{l.overtime > 0 ? ` · ${l.overtime}h over` : ''}</div>
              </>
            )}
            {tc && (tc.outsideOpenItems > 0 || tc.teams.length > 0) && (
              <div className="twg-line" title={tc.sample && tc.sample.length ? `Elsewhere: ${tc.sample.join('; ')}` : ''}>
                {tc.outsideOpenItems > 0 ? `+${tc.outsideOpenItems} open items in other spaces` : ''}
                {tc.outsideOpenItems > 0 && tc.teams.length ? ' · ' : ''}
                {tc.teams.join(', ')}
              </div>
            )}
          </button>
        );
      })}
    </div>
    {(hidden > 0 || showAll) && technicians.length > SHOWN + 2 && (
      <div className="team-more">
        <button className="btn" onClick={() => setShowAll(!showAll)}>{showAll ? `Show only the ${SHOWN} busiest` : `Show all ${technicians.length} technicians`}</button>
        {!showAll && <span className="muted">Showing the {visible.length} busiest and anyone with a change today.</span>}
      </div>
    )}
    </>
  );
}

/** Day timeline: each technician's jobs in order, against their SLA deadlines. */
export function Timeline({ plan, technicians, outIds, onOpen }) {
  const start = Date.parse(plan.now);
  const lastPoint = Math.max(...plan.jobs.filter((j) => j.finish).map((j) => Date.parse(j.finish)), start + 8 * HOUR);
  const end = Math.min(Math.max(lastPoint, start + 9 * HOUR), start + 14 * HOUR);
  const span = end - start;
  const pctOf = (ms) => `${Math.max(0, Math.min(100, ((ms - start) / span) * 100))}%`;
  const hours = [];
  for (let h = 0; h <= Math.floor(span / HOUR); h += 2) hours.push(start + h * HOUR);
  const uncovered = plan.jobs.filter((j) => !j.toTechId);
  const [showIdle, setShowIdle] = useState(false);
  // A person with no jobs and no change today only adds an empty line: fold them away.
  const busyRow = (t) => outIds.includes(t.id) || plan.jobs.some((j) => j.toTechId === t.id)
    || plan.rules.some((r) => r.techId === t.id);
  const rowsShown = showIdle ? technicians : technicians.filter(busyRow);
  const idleCount = technicians.length - technicians.filter(busyRow).length;

  return (
    <div className="card">
      <div className="row"><h3 style={{ margin: 0 }}>Today's timeline</h3><div className="spacer" />
        <span className="legend"><i className="sw critical" />critical <i className="sw high" />high <i className="sw normal" />normal <i className="sw late-sw" />late <i className="sw moved-sw" />moved</span>
      </div>
      <div className="tl">
        <div className="tl-axis">
          <div className="tl-name" />
          <div className="tl-track">
            {hours.map((h) => <span key={h} className="tl-tick" style={{ left: pctOf(h) }}>{fmtTime(new Date(h).toISOString())}</span>)}
          </div>
        </div>
        {rowsShown.map((t) => {
          const jobs = plan.jobs.filter((j) => j.toTechId === t.id);
          const out = outIds.includes(t.id);
          const load = plan.techLoads.find((l) => l.techId === t.id);
          const from = plan.rules.find((r) => r.type === 'techAvailableFrom' && r.techId === t.id);
          const until = plan.rules.find((r) => r.type === 'techLeavesAt' && r.techId === t.id);
          return (
            <div key={t.id} className={`tl-row ${out ? 'out' : ''}`}>
              <button className="tl-name link-plain" onClick={() => onOpen && onOpen(t.id)}>{t.name}{out && <span className="muted"> · out</span>}</button>
              <div className="tl-track">
                {from && <div className="tl-away" style={{ left: 0, width: pctOf(Date.parse(from.at)) }} title={`Arrives ${fmtTime(from.at)}`} />}
                {until && <div className="tl-away" style={{ left: pctOf(Date.parse(until.at)), right: 0 }} title={`Leaves ${fmtTime(until.at)}`} />}
                {load && load.outsideHours > 0 && (
                  <div className="tl-outside" style={{ left: 0, width: pctOf(start + load.outsideHours * HOUR) }} title="Work in other spaces (Teamwork Graph)" />
                )}
                {jobs.map((j) => {
                  const s = Date.parse(j.start), f = Date.parse(j.finish);
                  return (
                    <div key={j.id} className={`tl-job ${j.criticality} ${j.late ? 'late' : ''} ${j.moved ? 'moved' : ''}`}
                      style={{ left: pctOf(s), width: `calc(${pctOf(f)} - ${pctOf(s)})` }}
                      title={`${j.id} · ${j.machineName}\n${fmtTime(j.start)}–${fmtTime(j.finish)} · SLA ${fmtTime(j.dueAt)}\n${j.reason}`}>
                      <span>{j.machineName}</span>
                    </div>
                  );
                })}
                {jobs.map((j) => <span key={`d-${j.id}`} className={`tl-due ${j.late ? 'late' : ''}`} style={{ left: pctOf(Date.parse(j.dueAt)) }} />)}
              </div>
            </div>
          );
        })}
        {uncovered.length > 0 && (
          <div className="tl-row">
            <div className="tl-name bad">No one eligible</div>
            <div className="tl-track tl-uncovered">{uncovered.map((j) => <span key={j.id} className="lozenge late">{j.machineName}</span>)}</div>
          </div>
        )}
      </div>
      {idleCount > 0 && <button type="button" className="btn subtle" onClick={() => setShowIdle(!showIdle)}>{showIdle ? 'Hide people with no jobs' : `Show ${idleCount} ${idleCount === 1 ? 'person' : 'people'} with no jobs`}</button>}
      <div className="muted">Blocks are repair jobs in the order each person works them; ticks are SLA deadlines. Hover a block for the reason.</div>
    </div>
  );
}

/** Small evidence chip in the decision brief: real numbers from the engine, measured in this browser. */
function ProofChip({ evidence, solveMs, onStress }) {
  if (!evidence && !onStress) return null;
  return (
    <div className="proof-chip">
      {evidence && (
        <span className="proof-chip-main">
          <span><b>{evidence.total.toLocaleString('en-US')}</b> options checked<OptionsInfo /></span>
          <i className="sep" aria-hidden="true">·</i>
          <VerifiedText ev={evidence} compact />
          {typeof solveMs === 'number' && <><i className="sep" aria-hidden="true">·</i><span>solved in <b>{fmtMs(solveMs)}</b></span></>}
        </span>
      )}
      {onStress && <button type="button" className="link" onClick={onStress}>Stress test every failure →</button>}
    </div>
  );
}