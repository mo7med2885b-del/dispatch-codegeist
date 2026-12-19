import React, { useEffect, useRef, useState } from 'react';
import { fmtTime, openIssue } from './api';
import { VerifiedText } from './DecisionPanel';

/** Before -> after numbers. The one picture judges and managers should remember. */
export function Metrics({ metrics }) {
  const { before, after } = metrics;
  const cell = (label, b, a, lowerIsBetter = true) => (
    <div className="metric">
      <div className="label">{label}</div>
      <div className="value">
        <span className={b > 0 && lowerIsBetter ? 'bad' : ''}>{b}</span>
        <span className="arrow">→</span>
        <span className={a < b ? 'good' : a > 0 ? 'bad' : 'good'}>{a}</span>
      </div>
    </div>
  );
  return (
    <div className="metrics">
      {cell('Late jobs', before.late, after.late)}
      {cell('Critical late', before.criticalLate, after.criticalLate)}
      {cell('Uncovered jobs', before.unassigned, after.unassigned)}
      <div className="metric">
        <div className="label">Jobs moved</div>
        <div className="value">{after.moved}</div>
      </div>
    </div>
  );
}

/** Today's team: click a person to mark them out (only on "Today"). */
export function Availability({ technicians, outIds, onToggle, disabled }) {
  return (
    <div className="card">
      <h3>Who's working today?</h3>
      <div className="muted" style={{ marginBottom: 8 }}>Click a technician to mark them out. Dispatch re-plans instantly.</div>
      <div className="chips">
        {technicians.map((t) => (
          <button key={t.id} className={`chip ${outIds.includes(t.id) ? 'out' : ''}`} onClick={() => onToggle(t.id)} disabled={disabled}>
            {t.name}
            <small>{t.certs.join(' · ')} · {t.location}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

const nameOf = (techs, id) => (techs.find((t) => t.id === id) || {}).name || 'Unassigned';

/** "35 min", "1 h 5 min". */
const dur = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`);

/** One runner-up in plain words: who, when they would finish compared with the chosen person, and the plan cost. */
function altText(j, a) {
  let when;
  if (a.late) when = 'would finish late';
  else {
    const diff = Math.round((Date.parse(a.finish) - Date.parse(j.finish)) / 60000);
    when = diff === 0 ? 'finishes at the same time' : diff > 0 ? `finishes ${dur(diff)} later` : `finishes ${dur(-diff)} earlier`;
  }
  const cost = a.extraCost > 0 ? `+${a.extraCost} cost` : a.extraCost === 0 ? 'same cost' : `${a.extraCost} cost`;
  return `${a.name}, ${when}, ${cost}`;
}

/** Short evidence line under the reason: how many people could do the job and who came second. */
function evidenceLine(j, eligible) {
  if (!j.toTechId) return null;
  const parts = [];
  if (typeof eligible === 'number' && eligible > 0) parts.push(eligible === 1 ? 'The only eligible technician' : `Chosen among ${eligible} eligible technicians`);
  const a = j.alternatives && j.alternatives[0];
  if (a) parts.push(`Runner-up: ${altText(j, a)}`);
  return parts.length ? parts.join(' · ') : null;
}

/** The plan: every move with its reason, how many people could take it, and the runner-up. */
export function PlanTable({ plan, technicians, eligibleCount }) {
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(null);
  const [expandAll, setExpandAll] = useState(false);
  const all = showAll ? plan.jobs : plan.moves;
  const FIRST = 8; // a long list pushes the rest of the page away: show the first rows, then the rest on request
  const rows = expandAll ? all : all.slice(0, FIRST);
  const toggle = (id) => setOpen(open === id ? null : id);
  return (
    <div className="card">
      <div className="row">
        <h3 style={{ margin: 0 }}>{showAll ? `Full plan (${plan.jobs.length} jobs)` : `Changes (${plan.moves.length})`}</h3>
        <div className="spacer" />
        <span className="muted">Click a row to see the other choices the engine priced.</span>
        <button className="btn subtle" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show changes only' : 'Show full plan'}</button>
      </div>
      {rows.length === 0 ? (
        <p className="muted">No changes needed. The current assignments already respect every rule.</p>
      ) : (
        <div className="table-scroll">
        <table className="grid plan-grid" style={{ marginTop: 8 }}>
          <thead>
            <tr><th>Work order</th><th>Machine</th><th>From → To</th><th>Finish / SLA</th><th>Why</th></tr>
          </thead>
          <tbody>
            {rows.map((j) => {
              const evidence = evidenceLine(j, eligibleCount ? eligibleCount(j) : null);
              const isOpen = open === j.id;
              return (
                <React.Fragment key={j.id}>
                  <tr
                    className={`clickable ${isOpen ? 'row-selected' : ''}`}
                    tabIndex={0}
                    aria-expanded={isOpen}
                    onClick={() => toggle(j.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(j.id); } }}
                  >
                    <td>
                      {j.synthetic ? <span className="lozenge new">New</span> : (
                        <button className="link" onClick={(e) => { e.stopPropagation(); openIssue(j.id); }}>{j.id}</button>
                      )}
                      <div className="muted">{j.title}</div>
                    </td>
                    <td><span className={`lozenge ${j.criticality}`}>{j.criticality}</span><div>{j.machineName}</div><div className="muted">{j.location}</div></td>
                    <td>{j.fromTechId ? nameOf(technicians, j.fromTechId) : '-'} → <strong>{nameOf(technicians, j.toTechId)}</strong></td>
                    <td>
                      {fmtTime(j.finish)} / {fmtTime(j.dueAt)}{' '}
                      <span className={`lozenge ${j.late ? 'late' : 'ok'}`}>{j.late ? 'late' : 'on time'}</span>
                    </td>
                    <td className="why">
                      {j.reason}
                      {evidence && <div className="why-evidence">{evidence}</div>}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={5}>
                        <div className="alts">
                          <strong>Other choices the engine priced for this job: </strong>
                          {j.alternatives.length === 0 ? 'none (no one else is eligible)' : (
                            <ul className="alts-list">
                              {j.alternatives.map((a, i) => (
                                <li key={a.techId}>
                                  <strong>{i === 0 ? 'Runner-up' : 'Next'}: {a.name}</strong>{' '}
                                  {a.late ? 'would finish late' : `finishes ${fmtTime(a.finish)}`}, {a.experience} past repair{a.experience === 1 ? '' : 's'}, {a.extraCost > 0 ? `+${a.extraCost} on the plan's cost` : a.extraCost === 0 ? 'same plan cost' : `${a.extraCost} on the plan's cost`}
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="muted">Cost is the engine's score for the whole plan (late jobs, overtime, changes, experience). Lower is better; the chosen person gives the lowest.</div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
      {all.length > FIRST && (
        <div className="plan-more">
          <button className="btn" onClick={() => setExpandAll(!expandAll)}>{expandAll ? `Show the first ${FIRST}` : `Show all ${all.length}`}</button>
          {!expandAll && <span className="muted">Showing {FIRST} of {all.length}, the most urgent first.</span>}
        </div>
      )}
    </div>
  );
}

/** Warnings worth a human look before executing. */
export function Flags({ flags }) {
  const [all, setAll] = useState(false);
  if (!flags || !flags.length) return null;
  const LIMIT = 5; // a big team can produce dozens of notes: show the first few
  const shown = all ? flags : flags.slice(0, LIMIT);
  return (
    <div className="banner warning">
      <strong>Worth a look{flags.length > LIMIT ? ` (${flags.length})` : ''}:</strong>
      <ul className="flags">{shown.map((f) => <li key={f}>{f}</li>)}</ul>
      {flags.length > LIMIT && <button className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${flags.length}`}</button>}
    </div>
  );
}

/**
 * What Execute will do in Jira. A technician linked to a Jira user gets the ticket assigned;
 * a technician without one only gets a comment on the ticket (the assignee field is not changed).
 */
export function executeSummary(plan, technicians) {
  const todo = plan.jobs.filter((j) => j.moved || j.synthetic);
  const byId = Object.fromEntries(technicians.map((t) => [t.id, t]));
  const isLinked = (job) => !!(byId[job.toTechId] && byId[job.toTechId].accountId);
  const commentJobs = todo.filter((j) => !isLinked(j));
  const unlinked = [...new Set(commentJobs.map((j) => j.toTechId).filter((id) => byId[id]))].map((id) => byId[id].name);
  return { total: todo.length, reassigned: todo.length - commentJobs.length, commentedOnly: commentJobs.length, unlinked };
}

/**
 * Execute with an explicit confirmation dialog: the manager approves, Dispatch applies.
 * `goal` is the name of the chosen plan, `evidence` the numbers from the engine for the choices (see evidenceOf).
 */
export function ExecuteBar({ plan, technicians, onExecute, onSetup, busy, goal, evidence }) {
  const [confirming, setConfirming] = useState(false);
  const sum = executeSummary(plan, technicians);
  const changes = sum.total;
  if (!changes) return <div className="execute-inline"><span className="muted">Nothing to apply: the current assignments already fit every rule.</span></div>;
  return (
    <div className="execute-inline">
      <button className="btn primary lg" onClick={() => setConfirming(true)} disabled={busy}>
        {busy && <span className="spinner" />}Execute {changes} change{changes === 1 ? '' : 's'} in Jira
      </button>
      <span className="muted">Reassigns tickets and comments the reason on each. You approve first.</span>
      {confirming && (
        <ConfirmDialog
          plan={plan}
          sum={sum}
          goal={goal}
          evidence={evidence}
          busy={busy}
          onSetup={onSetup ? () => { setConfirming(false); onSetup(); } : null}
          onCancel={() => setConfirming(false)}
          onApply={() => { setConfirming(false); onExecute(); }}
        />
      )}
    </div>
  );
}

/** Modal dialog. Escape or a click outside cancels. Tab stays inside. Focus goes back to the Execute button. */
function ConfirmDialog({ plan, sum, goal, evidence, busy, onSetup, onCancel, onApply }) {
  const box = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    if (box.current) box.current.focus();
    return () => { if (opener && opener.focus) opener.focus(); };
  }, []);
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onCancel(); return; }
    if (e.key !== 'Tab' || !box.current) return;
    const items = [...box.current.querySelectorAll('button:not([disabled])')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  const names = sum.unlinked.length > 3 ? `${sum.unlinked.slice(0, 3).join(', ')} and ${sum.unlinked.length - 3} more` : sum.unlinked.join(', ');
  const m = plan.metrics;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="exec-title" ref={box} tabIndex={-1} onKeyDown={onKey}>
        <h2 id="exec-title">Apply {sum.total} change{sum.total === 1 ? '' : 's'} in Jira now?</h2>
        <dl className="modal-facts">
          {goal && <div><dt>Plan</dt><dd><strong>{goal}</strong></dd></div>}
          <div><dt>Result</dt><dd>Late jobs {m.before.late} → <strong>{m.after.late}</strong>, critical late {m.before.criticalLate} → <strong>{m.after.criticalLate}</strong></dd></div>
          {evidence && (
            <div><dt>Evidence</dt><dd><strong>{evidence.total.toLocaleString('en-US')}</strong> options checked, <VerifiedText ev={evidence} /></dd></div>
          )}
          <div><dt>In Jira</dt><dd><strong>{sum.reassigned}</strong> ticket{sum.reassigned === 1 ? '' : 's'} reassigned, <strong>{sum.commentedOnly}</strong> commented only</dd></div>
        </dl>
        {sum.commentedOnly > 0 && (
          <p className="muted modal-note">
            {sum.commentedOnly} ticket{sum.commentedOnly === 1 ? ' goes' : 's go'} to {sum.unlinked.length} technician{sum.unlinked.length === 1 ? '' : 's'} with no linked Jira user ({names}): only a comment is added, the assignee stays the same.{' '}
            {onSetup && <button type="button" className="link" onClick={onSetup}>Link them in Setup</button>}
          </p>
        )}
        <div className="modal-actions">
          <button className="btn subtle" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={onApply} disabled={busy}>{busy && <span className="spinner" />}Yes, apply</button>
        </div>
      </div>
    </div>
  );
}