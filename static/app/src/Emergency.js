import React from 'react';
import { HERO, HERO_RULES } from './engine/seed';

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];

/** True only when every person and machine of the ready-made emergency exists in the loaded data. */
export function heroAvailable(dataset) {
  if (!dataset || !HERO || !HERO_RULES) return false;
  return HERO.techOutIds.every((id) => dataset.technicians.some((t) => t.id === id))
    && dataset.machines.some((m) => m.id === HERO.machineDownId);
}

const sameRules = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * One-click demo of a bad morning: a few technicians sick and a critical machine down.
 * It only changes today's rules (the same flow as the person panel). Nothing is executed in Jira.
 */
export function EmergencyBar({ dataset, todayRules, onTry, onClear }) {
  if (!heroAvailable(dataset)) return null;
  const rules = HERO_RULES(dataset);
  const active = sameRules(todayRules, rules);
  const names = HERO.techOutIds.map((id) => dataset.technicians.find((t) => t.id === id).name);
  const m = dataset.machines.find((x) => x.id === HERO.machineDownId);
  const count = WORDS[names.length] || String(names.length);
  return (
    <div className={`emerg ${active ? 'on' : ''}`}>
      <span className="emerg-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l10 18H2z" /><path d="M12 10v5" /><circle cx="12" cy="18" r="0.6" fill="currentColor" /></svg>
      </span>
      <div className="emerg-text">
        <strong>{active ? 'The 7 AM emergency is on' : 'A bad morning, ready to try'}</strong>
        <span>{count} technicians called in sick ({names.join(', ')}) and {m.name} at {m.location} failed.</span>
      </div>
      <div className="row">
        {!active && <button type="button" className="btn primary" onClick={() => onTry(rules)}>Try the 7 AM emergency</button>}
        {todayRules.length > 0 && <button type="button" className="btn" onClick={() => onClear()} title="Back to a normal day: removes the real-world changes set on Today">Clear what-ifs</button>}
      </div>
    </div>
  );
}
