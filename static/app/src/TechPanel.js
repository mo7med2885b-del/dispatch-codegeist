import React, { useMemo, useState } from 'react';
import { fmtTime } from './api';
import { personSettings, settingsToRules, replacePersonRules } from './model';

const toTimeInput = (iso) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
/** "HH:MM" today (or tomorrow if already past) -> ISO */
const fromTimeInput = (hhmm, now) => {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const roundedLater = (now, hours) => {
  const d = new Date(now + hours * 3600e3);
  d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
  return d.toISOString();
};

/**
 * Side panel for one technician: availability today (in / partial / out),
 * sites they can work at, a job limit, a live preview of the effect,
 * their jobs in the current plan, and their experience.
 */
export default function TechPanel({ tech, baseRules, locations, now, solveRules, currentPlan, history, teamContext, canEditToday, onApply, onTryWhatIf, onClose, busy }) {
  const initial = useMemo(() => personSettings(baseRules, tech.id, locations), [baseRules, tech.id, locations]);
  const [s, setS] = useState(initial);
  const set = (patch) => setS((prev) => ({ ...prev, ...patch }));

  const draftRules = useMemo(() => replacePersonRules(baseRules, tech.id, settingsToRules(tech.id, s, locations)), [baseRules, tech.id, s, locations]);
  const changed = JSON.stringify(draftRules) !== JSON.stringify(baseRules);
  const preview = useMemo(() => (changed ? solveRules(draftRules) : null), [changed, draftRules, solveRules]);

  const myJobs = currentPlan.jobs.filter((j) => j.toTechId === tech.id);
  const types = [...new Set(history.map((h) => h.machineType))];
  const tc = teamContext && teamContext.byTech ? teamContext.byTech[tech.id] : null;

  const statusBtn = (value, label) => (
    <button className={`seg ${s.status === value ? 'on' : ''}`} onClick={() => set({
      status: value,
      from: value === 'partial' && !s.from && !s.until ? roundedLater(now, 2) : s.from,
    })}>{label}</button>
  );

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${tech.name} today`}>
        <div className="drawer-head">
          <span className="avatar lg">{tech.name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase()}</span>
          <div style={{ flex: 1 }}>
            <h2>{tech.name}</h2>
            <div className="muted">{tech.location} · certified for {tech.certs.join(', ')}</div>
          </div>
          <button className="btn subtle icon" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <section>
          <h4>Today</h4>
          <div className="segmented">
            {statusBtn('in', 'Available')}
            {statusBtn('partial', 'Part of the day')}
            {statusBtn('out', 'Out all day')}
          </div>
          {s.status === 'partial' && (
            <div className="time-row">
              <label>
                <input type="checkbox" checked={!!s.from} onChange={(e) => set({ from: e.target.checked ? roundedLater(now, 2) : null })} />
                Arrives at
                <input type="time" value={s.from ? toTimeInput(s.from) : ''} disabled={!s.from} onChange={(e) => e.target.value && set({ from: fromTimeInput(e.target.value, now) })} />
              </label>
              <label>
                <input type="checkbox" checked={!!s.until} onChange={(e) => set({ until: e.target.checked ? roundedLater(now, 5) : null })} />
                Leaves at
                <input type="time" value={s.until ? toTimeInput(s.until) : ''} disabled={!s.until} onChange={(e) => e.target.value && set({ until: fromTimeInput(e.target.value, now) })} />
              </label>
            </div>
          )}
        </section>

        {s.status !== 'out' && (
          <>
            <section>
              <h4>Sites they can work at</h4>
              <div className="check-row">
                {locations.map((l) => (
                  <label key={l} className={`check-pill ${s.allowed.includes(l) ? 'on' : ''}`}>
                    <input type="checkbox" checked={s.allowed.includes(l)} onChange={(e) => set({ allowed: e.target.checked ? [...s.allowed, l] : s.allowed.filter((x) => x !== l) })} />
                    {l}
                  </label>
                ))}
              </div>
            </section>
            <section>
              <h4>Job limit</h4>
              <div className="row">
                <label className="row" style={{ gap: 6 }}>
                  <input type="checkbox" checked={s.maxJobs != null} onChange={(e) => set({ maxJobs: e.target.checked ? 3 : null })} />
                  At most
                </label>
                <div className="stepper">
                  <button className="btn subtle" disabled={s.maxJobs == null || s.maxJobs <= 0} onClick={() => set({ maxJobs: s.maxJobs - 1 })}>−</button>
                  <span>{s.maxJobs == null ? '–' : s.maxJobs}</span>
                  <button className="btn subtle" disabled={s.maxJobs == null || s.maxJobs >= 12} onClick={() => set({ maxJobs: s.maxJobs + 1 })}>+</button>
                </div>
                <span className="muted">jobs today</span>
              </div>
            </section>
          </>
        )}

        <section className={`preview ${changed ? 'live' : ''}`}>
          {changed ? (
            <>
              <div className="muted">If you apply this</div>
              <div className="preview-line">
                Late jobs <strong className={preview.metrics.after.late ? 'bad' : 'good'}>{preview.metrics.after.late}</strong>
                {' · '}critical late <strong className={preview.metrics.after.criticalLate ? 'bad' : 'good'}>{preview.metrics.after.criticalLate}</strong>
                {' · '}{preview.metrics.after.moved} jobs moved
              </div>
              {preview.flags.slice(0, 2).map((f) => <div key={f} className="muted">⚠ {f}</div>)}
            </>
          ) : <div className="muted">Change an option to preview its effect on the plan.</div>}
        </section>

        <div className="drawer-actions">
          {canEditToday && <button className="btn primary" disabled={!changed || busy} onClick={() => onApply(draftRules)}>Apply to today</button>}
          <button className="btn" disabled={!changed || busy} onClick={() => onTryWhatIf(settingsToRules(tech.id, s, locations))}>Try as what-if</button>
          <div className="spacer" />
          <button className="btn subtle" onClick={() => setS(personSettings([], tech.id, locations))}>Reset</button>
        </div>

        <section>
          <h4>In the current plan ({myJobs.length} jobs)</h4>
          {myJobs.length === 0 ? <div className="muted">No jobs.</div> : (
            <ul className="job-list">
              {myJobs.map((j) => (
                <li key={j.id}>
                  <span className={`dot-crit ${j.criticality}`} />
                  <span className="job-time">{fmtTime(j.start)}–{fmtTime(j.finish)}</span>
                  <span className="job-title">{j.machineName}</span>
                  <span className={`lozenge ${j.late ? 'late' : 'ok'}`}>{j.late ? 'late' : 'on time'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h4>Experience</h4>
          <div className="tags">
            {types.filter((t) => tech.certs.includes(t)).map((t) => (
              <span key={t} className="tag">{t}: {history.filter((h) => h.techId === tech.id && h.machineType === t).length} repairs</span>
            ))}
          </div>
          {tc && (
            <div className="twg-box">
              <strong>From Teamwork Graph</strong>
              <div>{tc.outsideOpenItems > 0 ? `${tc.outsideOpenItems} open work items in other spaces (counted in their day)` : 'No open work in other spaces'}</div>
              {tc.teams.length > 0 && <div>Teams: {tc.teams.join(', ')}</div>}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
