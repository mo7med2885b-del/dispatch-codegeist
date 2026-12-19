import React, { useState } from 'react';
import { fmtTime, openIssue } from './api';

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

/** The plan: every move with its reason and the next-best alternatives. */
export function PlanTable({ plan, technicians }) {
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(null);
  const rows = showAll ? plan.jobs : plan.moves;
  return (
    <div className="card">
      <div className="row">
        <h3 style={{ margin: 0 }}>{showAll ? `Full plan (${plan.jobs.length} jobs)` : `Changes (${plan.moves.length})`}</h3>
        <div className="spacer" />
        <button className="btn subtle" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show changes only' : 'Show full plan'}</button>
      </div>
      {rows.length === 0 ? (
        <p className="muted">No changes needed. The current assignments already respect every rule.</p>
      ) : (
        <table className="grid" style={{ marginTop: 8 }}>
          <thead>
            <tr><th>Work order</th><th>Machine</th><th>From → To</th><th>Finish / SLA</th><th>Why</th></tr>
          </thead>
          <tbody>
            {rows.map((j) => (
              <React.Fragment key={j.id}>
                <tr className="clickable" onClick={() => setOpen(open === j.id ? null : j.id)}>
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
                  <td className="why">{j.reason}</td>
                </tr>
                {open === j.id && (
                  <tr>
                    <td colSpan={5}>
                      <div className="alts">
                        <strong>Next-best options: </strong>
                        {j.alternatives.length === 0 ? 'none (no one else is eligible)' : j.alternatives.map((a) => (
                          <span key={a.techId} style={{ marginRight: 16 }}>
                            {a.name}: finishes {fmtTime(a.finish)}{a.late ? ' (late)' : ''}, {a.experience} past repairs
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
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

/** Execute with an explicit confirmation step: the manager approves, Dispatch applies. */
export function ExecuteBar({ plan, technicians, onExecute, onSetup, busy }) {
  const [confirming, setConfirming] = useState(false);
  const sum = executeSummary(plan, technicians);
  const changes = sum.total;
  if (!changes) return <div className="execute-inline"><span className="muted">Nothing to apply: the current assignments already fit every rule.</span></div>;
  const names = sum.unlinked.length > 3 ? `${sum.unlinked.slice(0, 3).join(', ')} and ${sum.unlinked.length - 3} more` : sum.unlinked.join(', ');
  return (
    <div className={`execute-inline ${confirming ? 'confirm' : ''}`}>
      {!confirming ? (
        <>
          <button className="btn primary" onClick={() => setConfirming(true)} disabled={busy}>Execute {changes} change{changes === 1 ? '' : 's'} in Jira</button>
          <span className="muted">Reassigns tickets and comments the reason on each. You approve first.</span>
        </>
      ) : (
        <>
          <div className="confirm-text">
            <strong>Apply {changes} change{changes === 1 ? '' : 's'} in Jira now?</strong>
            <ul>
              <li><strong>{sum.reassigned}</strong> ticket{sum.reassigned === 1 ? '' : 's'} will be reassigned in Jira.</li>
              {sum.commentedOnly > 0 && (
                <li>
                  <strong>{sum.commentedOnly}</strong> ticket{sum.commentedOnly === 1 ? '' : 's'} go{sum.commentedOnly === 1 ? 'es' : ''} to {sum.unlinked.length} technician{sum.unlinked.length === 1 ? '' : 's'} with no linked Jira user ({names}): only a comment is added, the assignee stays the same.{' '}
                  {onSetup && <button className="link" onClick={() => { setConfirming(false); onSetup(); }}>Link them in Setup</button>}
                </li>
              )}
            </ul>
          </div>
          <div className="confirm-actions">
            <button className="btn primary" onClick={() => { setConfirming(false); onExecute(); }} disabled={busy}>
              {busy && <span className="spinner" />}Yes, apply
            </button>
            <button className="btn subtle" onClick={() => setConfirming(false)} disabled={busy}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}