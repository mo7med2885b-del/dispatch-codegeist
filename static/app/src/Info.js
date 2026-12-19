import React, { useCallback, useEffect, useRef, useState } from 'react';
import './decision.css';

/** The plain-words answer to "what is an option?". One place, so every number in the app says the same. */
export const OPTION_HELP = [
  'An option is one change the engine priced: giving a job to a technician, moving a job, or swapping two jobs.',
  'The count comes from the engine itself, not from an estimate.',
];
export const OPTION_PROOF = 'The engine proves that no single move or swap improves the plan; it does not prove it is the best possible plan.';

const WIDTH = 300;

/**
 * A small (i) button that opens a short help card. Opens on click or Enter, closes on Escape,
 * a click outside, scrolling or resizing. The card is placed with fixed coordinates, so it is
 * never cut off by a card with overflow hidden (the dark stress test card, tables).
 */
export function InfoTip({ title, children, label = 'What is this?', className = '' }) {
  const [pos, setPos] = useState(null); // null = closed
  const btn = useRef(null);
  const card = useRef(null);

  const close = useCallback((giveFocusBack) => {
    setPos(null);
    if (giveFocusBack && btn.current) btn.current.focus();
  }, []);

  const toggle = () => {
    if (pos) { close(false); return; }
    const r = btn.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - WIDTH - 8, r.left + r.width / 2 - WIDTH / 2));
    const below = r.bottom + 8 + 190 < window.innerHeight;
    setPos(below ? { left, top: r.bottom + 8 } : { left, bottom: window.innerHeight - r.top + 8 });
  };

  useEffect(() => {
    if (!pos) return undefined;
    const onDown = (e) => {
      if (card.current && card.current.contains(e.target)) return;
      if (btn.current && btn.current.contains(e.target)) return;
      close(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(true); } };
    const onAway = () => close(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onAway, true);
    window.addEventListener('resize', onAway);
    if (card.current) card.current.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onAway, true);
      window.removeEventListener('resize', onAway);
    };
  }, [pos, close]);

  return (
    <span className={`info-wrap ${className}`}>
      <button type="button" ref={btn} className="info-btn" aria-label={label} aria-expanded={!!pos} aria-haspopup="dialog" onClick={toggle}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M8 7.2v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="8" cy="4.8" r="0.95" fill="currentColor" />
        </svg>
      </button>
      {pos && (
        <span ref={card} className="info-pop" role="dialog" aria-label={title} tabIndex={-1} style={{ ...pos, width: WIDTH }}>
          <strong>{title}</strong>
          {children}
        </span>
      )}
    </span>
  );
}

/** The ready-made help for every "options checked" number. */
export function OptionsInfo({ className }) {
  return (
    <InfoTip title="What is an option?" label="What is an option?" className={className}>
      <span className="info-text">{OPTION_HELP.join(' ')}</span>
      <span className="info-text soft">{OPTION_PROOF}</span>
    </InfoTip>
  );
}
