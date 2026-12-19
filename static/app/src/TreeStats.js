import React, { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './TreeCommon';
import { OptionsInfo } from './Info';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** A number that counts up from its last value to the new one (no animation if motion is reduced). */
function CountUp({ value, ms = 800 }) {
  const ok = isNum(value);
  const [shown, setShown] = useState(ok && prefersReducedMotion() ? value : 0);
  const last = useRef(shown);
  useEffect(() => {
    if (!ok) return undefined;
    if (prefersReducedMotion()) { last.current = value; setShown(value); return undefined; }
    const from = last.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3); // ease out: fast first, slow at the end
      const v = Math.round(from + (value - from) * eased);
      last.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ok, ms]);
  return <>{ok ? shown.toLocaleString('en-US') : '-'}</>;
}

/** "3 ms", "0.4 ms" or "<1 ms". */
function fmtMs(ms) {
  if (ms < 1) return '<1 ms';
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

/**
 * "Engine proof" strip: shows how much real work the plain-code solver did for the selected scenario.
 * Reads `node.stats` ({ optionsChecked, mode, people, jobs, rounds }) and `node.solveMs`.
 * Both are optional: the strip hides itself when neither is there, and shows only the fields it has.
 */
export function EngineProof({ node }) {
  const stats = node && node.stats && typeof node.stats === 'object' ? node.stats : null;
  const ms = node && isNum(node.solveMs) ? node.solveMs : null;
  if (!stats && ms === null) return null;

  const items = [];
  if (stats && isNum(stats.optionsChecked)) items.push({ key: 'opt', value: stats.optionsChecked, label: 'options checked', hero: true });
  if (stats && isNum(stats.people)) items.push({ key: 'ppl', value: stats.people, label: 'people' });
  if (stats && isNum(stats.jobs)) items.push({ key: 'jobs', value: stats.jobs, label: 'jobs' });
  const extra = [
    stats && stats.mode ? `mode: ${stats.mode}` : null,
    stats && isNum(stats.rounds) ? `${stats.rounds} round${stats.rounds === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(' · ');

  const spoken = [
    ...items.map((i) => `${i.value.toLocaleString('en-US')} ${i.label}`),
    ms !== null ? `solved in ${fmtMs(ms)}` : null,
    'plain code, same input same plan',
  ].filter(Boolean).join(', ');

  return (
    <div className="tree-proof" role="group" aria-label={`Engine proof: ${spoken}`}>
      <span className="tree-proof-tag" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 16 16"><path d="M3 2h10v3H3zM3 7h10v3H3zM3 12h10v2H3z" fill="currentColor" opacity="0.9" /></svg>
        Engine proof
      </span>
      {items.map((i) => (
        <span key={i.key} className={`tree-proof-item ${i.hero ? 'big' : ''}`}>
          <strong><CountUp value={i.value} /></strong> {i.label}{i.hero && <OptionsInfo />}
        </span>
      ))}
      {ms !== null && <span className="tree-proof-item" aria-hidden="true" title="Measured in this browser"><strong>{fmtMs(ms)}</strong> to solve</span>}
      <span className="spacer" />
      {extra && <span className="tree-proof-extra" aria-hidden="true">{extra}</span>}
      <span className="tree-proof-note" aria-hidden="true">Plain code. Same input, same plan.</span>
    </div>
  );
}
