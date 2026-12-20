import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, askAgent, fmtDay, fmtTime } from './api';
import { PlanTable, Flags, ExecuteBar } from './PlanView';
import { TreeCanvas, AddWhatIf, CompareTable } from './ScenarioTree';
import { Logo, Hero, TeamCards, Timeline } from './Visuals';
import TechPanel from './TechPanel';
import SetupView from './SetupView';
import { StressPanel } from './StressView';
import { SpofCard, ScaleBench } from './StressExtras';
import { useStressRun } from './StressRun';
import { EmergencyBar } from './Emergency';
import DecisionPanel, { evidenceOf, planEvidenceOf } from './DecisionPanel';
import { effectiveRules, depthOf, makeSolver, makeComparer, makeEligibleCounter, goalWord, describeRule, personChips } from './model';

/**
 * Dispatch: team context in -> a decision out -> work moves forward in Jira.
 * The engine runs here in the browser, so every change re-plans instantly;
 * changes are saved to the app in the background.
 */
export default function App() {
  const [server, setServer] = useState(null); // data from getState
  const [nodes, setNodes] = useState([]); // scenario tree (local copy, saved in background)
  const [now, setNow] = useState(Date.now());
  const [selectedId, setSelectedId] = useState('root');
  const [tab, setTab] = useState('plan');
  const [panelTech, setPanelTech] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(0);
  const [toast, setToast] = useState(null); // { kind, text }
  const [fatal, setFatal] = useState(null);
  const [aiText, setAiText] = useState('');
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [goalPick, setGoalPick] = useState(null); // { goal, key }: the choice made on the Plan tab, for one rule set
  const [seedProg, setSeedProg] = useState(null); // { created, total } while the demo data is loading
  const toastTimer = useRef(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const notify = (kind, text, ms = 4500) => {
    setToast({ kind, text });
    clearTimeout(toastTimer.current);
    if (ms) toastTimer.current = setTimeout(() => setToast(null), ms);
  };

  const load = useCallback(async (refresh = false) => {
    const s = await call('getState', { refresh });
    // React 16 doesn't batch updates after await: set the tree before the data that needs it.
    if (s.ready) setNodes(s.nodes.map(({ id, parentId, label, rules, createdBy, createdAt }) => ({ id, parentId, label, rules, createdBy, createdAt })));
    setNow(Date.now());
    setServer(s);
    return s;
  }, []);

  useEffect(() => { load().catch((e) => setFatal(e.message)); }, [load]);

  // ---- local engine
  const dataset = useMemo(() => (server && server.ready ? {
    technicians: server.technicians, machines: server.machines, workOrders: server.workOrders,
    history: server.history, teamContext: server.teamContext,
  } : null), [server]);
  const solveRules = useMemo(() => (dataset ? makeSolver(dataset, now) : null), [dataset, now]);
  const todayRules = useMemo(() => (nodes[0] ? nodes[0].rules : []), [nodes]);
  const stress = useStressRun(dataset, now, todayRules);
  const locations = useMemo(() => (dataset ? [...new Set(dataset.machines.map((m) => m.location))].sort() : []), [dataset]);

  // Solve time per rule set, measured here in the browser (the first solve is the real one; later ones are cache hits).
  const solveTimes = useRef({ solver: null, byKey: {} });
  const enriched = useMemo(() => {
    if (!solveRules) return [];
    if (solveTimes.current.solver !== solveRules) solveTimes.current = { solver: solveRules, byKey: {} };
    return nodes.map((n) => {
      const rules = effectiveRules(nodes, n.id);
      const key = JSON.stringify(rules);
      const t0 = performance.now();
      const res = solveRules(rules);
      if (solveTimes.current.byKey[key] === undefined) solveTimes.current.byKey[key] = performance.now() - t0;
      return { ...n, depth: depthOf(nodes, n.id), ruleLabels: n.rules.map((r) => describeRule(r, dataset)), metrics: res.metrics, flags: res.flags, stats: res.stats, solveMs: solveTimes.current.byKey[key] };
    });
  }, [nodes, solveRules, dataset]);

  const selected = enriched.find((n) => n.id === selectedId) || enriched[0];
  // The four choices (goals) for the selected scenario, solved once and cached, so switching is instant.
  const comparer = useMemo(() => (dataset ? makeComparer(dataset, now) : null), [dataset, now]);
  const decision = useMemo(() => (comparer && selected ? comparer(effectiveRules(nodes, selected.id)) : null), [comparer, nodes, selected]);
  // The chosen goal: the manager's pick for this rule set, otherwise the engine's recommendation.
  const goal = decision
    ? (goalPick && goalPick.key === decision.key && decision.comparison.options.some((o) => o.goal === goalPick.goal) ? goalPick.goal : decision.comparison.recommended)
    : null;
  const plan = useMemo(() => {
    if (!decision || !selected) return null;
    const option = decision.comparison.options.find((o) => o.goal === goal) || decision.comparison.options[0];
    return { ...option.result, scenario: { id: selected.id, label: selected.label } };
  }, [decision, goal, selected]);
  // How many technicians could take each job (for the evidence line in the changes table).
  const eligibleCount = useMemo(() => (dataset && plan ? makeEligibleCounter(dataset, plan.rules, now) : null), [dataset, plan, now]);
  // The same choice for the live preview in the person panel.
  const goalSolver = useMemo(() => (dataset && goal && goal !== 'balanced' ? makeSolver(dataset, now, goal) : solveRules), [dataset, now, goal, solveRules]);

  // ---- background save helper
  const save = async (fn, revert) => {
    setSaving((x) => x + 1);
    try { return await fn(); } catch (e) { if (revert) revert(); notify('error', e.message); return null; } finally { setSaving((x) => x - 1); }
  };

  // ---------------------------------------------------------------- loading / errors / onboarding
  if (fatal) {
    return (
      <div className="app"><Header />
        <div className="banner error row" role="alert">
          <span>Dispatch could not load: {fatal}</span>
          <div className="spacer" />
          <button className="btn" onClick={() => { setFatal(null); load().catch((e) => setFatal(e.message)); }}>Try again</button>
        </div>
      </div>
    );
  }
  if (!server) return <div className="app"><Header /><Skeleton /></div>;

  if (!server.ready) {
    // Creating the tickets takes several calls (the backend works in short steps and saves its
    // progress). Keep calling until it says `done`. If a step fails, the same button resumes.
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const seed = async () => {
      setBusy(true);
      setSeedProg((p) => p || (server.seeding ? { created: server.seeding.created, total: server.seeding.total } : { created: 0, total: 0 }));
      try {
        let r = null;
        for (let guard = 0; guard < 200 && mounted.current; guard++) {
          r = await call('seedDemo');
          if (r.done) break;
          setSeedProg({ created: r.created, total: r.total });
          if (r.busy) {
            // Someone else (another tab or person) is loading: wait, then look at the saved state.
            await wait(2500);
            const s = await load();
            if (s.ready) { r = { done: true }; break; }
            if (s.seeding) setSeedProg({ created: s.seeding.created, total: s.seeding.total });
          } else {
            await wait(300);
          }
        }
        await load();
        if (r && r.done && r.technicians) notify('success', `Loaded ${r.created} work orders and ${r.technicians} technicians (${r.mappedToUsers} linked to people on this site).`);
        else if (r && r.done) notify('success', 'The demo data is loaded.');
      } catch (e) {
        // Progress is saved on the server: show how far it got and let the user press the button again.
        const s = await load().catch(() => null);
        if (s && s.ready) return; // finished by someone else in the meantime
        notify('error', `${e.message} Loading stopped. Press the button again to continue where it stopped.`, 0);
      } finally { if (mounted.current) { setBusy(false); setSeedProg(null); } }
    };
    const resume = !busy && server.seeding && server.seeding.created > 0 ? server.seeding : null;
    const prog = seedProg && seedProg.total ? seedProg : resume;
    const pct = prog && prog.total ? Math.min(100, Math.round((prog.created / prog.total) * 100)) : 0;
    return (
      <div className="app">
        <Header />
        <div className="onboard card">
          <div className="onboard-logo"><Logo size={72} /></div>
          <h2>Plan maintenance work in one click</h2>
          <p>When someone is out or a machine fails, Dispatch re-plans every open work order using your team's context (certifications, workload, SLA deadlines, repair history and Teamwork Graph). Then it applies the plan in Jira after you approve.</p>
          <div className="onboard-grid">
            <div><strong>~120</strong><span>work orders created as tickets in this space</span></div>
            <div><strong>36</strong><span>technicians, linked to people on this site where possible</span></div>
            <div><strong>42</strong><span>machines at 12 customer sites, with repair history</span></div>
          </div>
          {(busy || prog) && (
            <div className="seed-progress" role="progressbar" aria-valuemin={0} aria-valuemax={prog ? prog.total : 100} aria-valuenow={prog ? prog.created : 0}>
              <div className="seed-track"><div className={`seed-fill ${prog ? '' : 'indeterminate'}`} style={prog ? { width: `${pct}%` } : undefined} /></div>
              <div className="seed-label">
                {busy ? (prog ? `Creating work orders ${prog.created} / ${prog.total}` : 'Starting…') : `Paused at ${prog.created} / ${prog.total} work orders. Press the button to continue.`}
              </div>
            </div>
          )}
          <button className="btn primary lg" disabled={busy} onClick={seed}>
            {busy && <span className="spinner" />}{busy ? 'Creating work orders…' : resume ? 'Continue loading demo data' : 'Load demo maintenance data'}
          </button>
          {busy && <div className="muted" style={{ marginTop: 10 }}>This creates real tickets in Jira, in a few steps. Keep this page open.</div>}
        </div>
        <Toast toast={toast} onClose={() => setToast(null)} />
      </div>
    );
  }
  if (!selected || !plan) return <div className="app"><Header /><Skeleton /></div>;
  const root = nodes[0];
  const fmt = (iso) => fmtTime(iso);

  // ---------------------------------------------------------------- actions
  const applyToday = (rules) => {
    const prev = nodes;
    setNodes((ns) => ns.map((n) => (n.id === 'root' ? { ...n, rules } : n)));
    setSelectedId('root');
    setPanelTech(null);
    save(() => call('setTodayRules', { rules }), () => setNodes(prev));
  };

  const createBranch = async (payload) => {
    const node = await save(() => call('createScenario', payload));
    if (!node) return;
    setNodes((ns) => [...ns, node]);
    setSelectedId(node.id);
    notify('success', `What-if "${node.label}" added.`);
  };

  // ---- stress test hooks into the tree
  const rootBranches = nodes.filter((n) => n.parentId === 'root');
  const maxChildren = (server.limits && server.limits.maxChildren) || 3;
  const stressApi = {
    maxChildren,
    rootFull: rootBranches.length >= maxChildren,
    branchFor: (r) => rootBranches.find((n) => JSON.stringify(n.rules) === JSON.stringify(r.rules)) || null,
    add: (r) => createBranch({ parentId: 'root', label: r.label, rules: r.rules, source: 'stress' }),
    show: (id) => {
      setSelectedId(id);
      const el = document.querySelector('.tree-layout');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    openCompare: () => {
      const el = document.getElementById('compare-scenarios');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  };
  const openStress = () => { setTab('tree'); window.scrollTo(0, 0); };

  const tryPersonWhatIf = (personRules) => {
    if (!personRules.length) { notify('info', 'Set an option (out, partial day, sites or job limit) to try it as a what-if.'); return; }
    setPanelTech(null);
    createBranch({ parentId: selected.id, rules: personRules });
  };

  const removeScenario = (id) => {
    const prev = nodes;
    const drop = new Set([id]);
    let grew = true;
    while (grew) { grew = false; for (const n of nodes) if (n.parentId && drop.has(n.parentId) && !drop.has(n.id)) { drop.add(n.id); grew = true; } }
    setNodes((ns) => ns.filter((n) => !drop.has(n.id)));
    setSelectedId('root');
    save(() => call('deleteScenario', { scenarioId: id }), () => setNodes(prev));
  };

  const execute = async () => {
    setBusy(true);
    try {
      const res = await call('executeScenario', { scenarioId: selected.id, goal });
      await load();
      setSelectedId('root');
      const failed = res.failed != null ? res.failed : res.results.filter((r) => !r.ok).length;
      if (res.nothingToChange) notify('info', 'Nothing to change: the work orders already match this plan.');
      else notify(failed ? 'warning' : 'success', `Applied "${res.scenario}"${res.goal ? ` (${goalWord(res.goal)})` : ''} in Jira: ${resultText(res)}${failed ? `, ${failed} failed` : ''}. Late jobs ${res.metrics.before.late} → ${res.metrics.after.late}.`, 10000);
    } catch (e) { notify('error', e.message, 0); } finally { setBusy(false); }
  };

  const undo = async () => {
    setBusy(true);
    try {
      const res = await call('undoLastExecution');
      await load();
      setSelectedId('root');
      const back = res.reassignedBack != null
        ? `${res.reassignedBack} ticket${res.reassignedBack === 1 ? '' : 's'} returned to their previous owners, ${res.planWithdrawn || 0} plan${res.planWithdrawn === 1 ? '' : 's'} withdrawn (comment only)`
        : `${res.restored} work orders returned to their previous owners`;
      notify(res.failed ? 'warning' : 'success', `Undid "${res.scenario}": ${back}${res.failed ? `, ${res.failed} failed` : ''}.`, 8000);
    } catch (e) { notify('error', e.message, 0); } finally { setBusy(false); setConfirmUndo(false); }
  };

  const refresh = async () => {
    setBusy(true);
    try { await load(true); notify('info', 'Updated from Jira and Teamwork Graph.'); } catch (e) { notify('error', e.message); } finally { setBusy(false); }
  };

  const editWithAi = async () => {
    const prompt = `In Dispatch, branch from the scenario "${selected.label}" (id ${selected.id}) and simulate: ${aiText.trim()}. Then summarize the plan.`;
    const opened = await askAgent(prompt);
    if (opened) notify('info', 'Rovo is creating the branch. Click Refresh when it is done.', 8000);
    else notify('warning', `Open Rovo chat, pick the Dispatch agent and paste: ${prompt}`, 0);
  };

  const planRules = plan ? plan.rules : [];
  const evidence = evidenceOf(decision.comparison, decision.ms, plan);
  const planEvidence = plan ? planEvidenceOf(decision.ms, plan) : evidence;
  const outIds = planRules.filter((r) => r.type === 'techOut').map((r) => r.techId);
  const panelPerson = panelTech && dataset.technicians.find((t) => t.id === panelTech);

  return (
    <div className="app">
      <Header right={
        <div className="row">
          <span className={`save-state ${saving ? 'on' : ''}`}>{saving ? 'Saving…' : 'All changes saved'}</span>
          <span className={`pill ${server.settings && server.settings.slaSource === 'jsm' ? 'on' : ''}`} title="Change in Setup"><span className="dot" />SLAs · {server.settings && server.settings.slaSource === 'jsm' ? `live JSM (${server.sla.found})` : 'demo'}</span>
          <TwgPill tc={server.teamContext} />
          <button className="btn discovery" onClick={() => askAgent("What does today's dispatch look like?")}>Ask Dispatch agent</button>
          <button className="btn" onClick={refresh} disabled={busy}>{busy && <span className="spinner" />}Refresh</button>
        </div>
      } />

      {server.lastExecution && (
        <div className="banner info subtle-banner row">
          <span>
            {server.lastExecution.undoneAt ? 'Undone: ' : 'Last applied: '}
            <strong>{server.lastExecution.scenario}</strong>{server.lastExecution.goal ? ` (${goalWord(server.lastExecution.goal)})` : ''}, {fmtDay(server.lastExecution.undoneAt || server.lastExecution.at)}.
            {!server.lastExecution.undoneAt && ` Late jobs ${server.lastExecution.lateBefore} → ${server.lastExecution.lateAfter}, ${resultText(server.lastExecution)}.`}
            {!server.lastExecution.undoneAt && typeof server.lastExecution.optionsChecked === 'number' && ` ${server.lastExecution.optionsChecked.toLocaleString('en-US')} options checked${server.lastExecution.certificate ? ', verified: no single move or swap makes it better' : ''}.`}
          </span>
          <div className="spacer" />
          {server.lastExecution.undoable && (confirmUndo ? (
            <>
              <strong>Undo {server.lastExecution.changes.length} change{server.lastExecution.changes.length === 1 ? '' : 's'}?</strong>
              <button className="btn primary" onClick={undo} disabled={busy}>{busy && <span className="spinner" />}Yes, undo</button>
              <button className="btn subtle" onClick={() => setConfirmUndo(false)} disabled={busy}>Cancel</button>
            </>
          ) : <button className="btn" onClick={() => setConfirmUndo(true)} disabled={busy}>Undo</button>)}
        </div>
      )}

      <div className="tabs">
        <button className={`tab ${tab === 'plan' ? 'active' : ''}`} onClick={() => setTab('plan')}>Plan</button>
        <button className={`tab ${tab === 'tree' ? 'active' : ''}`} onClick={() => setTab('tree')}>What-if scenarios <span className="count">{nodes.length - 1}</span></button>
        <button className={`tab ${tab === 'team' ? 'active' : ''}`} onClick={() => setTab('team')}>Team experience</button>
        <button className={`tab ${tab === 'setup' ? 'active' : ''}`} onClick={() => setTab('setup')}>Setup</button>
        <div className="spacer" />
        {selected.id !== 'root' && (
          <div className="scope-chip">
            Viewing what-if: <strong>{selected.label}</strong>
            <button className="link" onClick={() => setSelectedId('root')}>back to Today</button>
          </div>
        )}
      </div>

      {tab === 'plan' && plan && (
        <>
          <EmergencyBar dataset={dataset} todayRules={root.rules} onTry={applyToday} onClear={() => applyToday([])} />
          <Hero plan={plan} evidence={planEvidence} goalLabel={goalWord(goal)} solveMs={decision.ms} onStress={openStress} action={<ExecuteBar plan={plan} technicians={dataset.technicians} goal={goalWord(goal)} evidence={planEvidence} onExecute={execute} onSetup={() => { setTab('setup'); window.scrollTo(0, 0); }} busy={busy} />} />
          <DecisionPanel decision={decision} goal={goal} onPick={(g) => setGoalPick({ goal: g, key: decision.key })} />
          <PlanTable plan={plan} technicians={dataset.technicians} eligibleCount={eligibleCount} />
          <Flags flags={plan.flags} />
          <div className="section-head">
            <h3>Team today</h3>
            <span className="muted">Click a person to set when they're in, where they can go, and a job limit. The plan updates instantly.</span>
          </div>
          <TeamCards technicians={dataset.technicians} plan={plan} teamContext={server.teamContext} rules={planRules} chipsFor={(rules, id) => personChips(rules, id, fmt)} onOpen={setPanelTech} />
          <Timeline plan={plan} technicians={dataset.technicians} outIds={outIds} onOpen={setPanelTech} />
        </>
      )}

      {tab === 'tree' && (
        <>
          <StressPanel stress={stress} dataset={dataset} api={stressApi} />
          <div className="sx-two">
            <SpofCard dataset={dataset} run={stress.run} />
            <ScaleBench dataset={dataset} now={now} todayRules={root.rules} />
          </div>
          <div className="tree-layout">
            <TreeCanvas nodes={enriched} selectedId={selected.id} onSelect={setSelectedId} />
            <div>
              <div className="card">
                <div className="row"><h3 style={{ margin: 0 }}>{selected.label}</h3><div className="spacer" />{selected.createdBy === 'rovo' && <span className="lozenge ai">Rovo</span>}</div>
                <div className="muted">{selected.id === 'root' ? "Today, including the real-world changes set on the Plan tab." : `Created by ${selected.createdBy === 'rovo' ? 'Rovo' : 'you'}`}</div>
                {selected.ruleLabels.length > 0 && <ul className="flags" style={{ marginTop: 8 }}>{selected.ruleLabels.map((l) => <li key={l}>{l}</li>)}</ul>}
                <div className="mini-stats">
                  <div><span>Late</span><strong className={selected.metrics.after.late ? 'bad' : 'good'}>{selected.metrics.before.late} → {selected.metrics.after.late}</strong></div>
                  <div><span>Critical</span><strong className={selected.metrics.after.criticalLate ? 'bad' : 'good'}>{selected.metrics.before.criticalLate} → {selected.metrics.after.criticalLate}</strong></div>
                  <div><span>Moved</span><strong>{selected.metrics.after.moved}</strong></div>
                </div>
                <div className="row" style={{ marginTop: 12 }}>
                  <button className="btn primary" onClick={() => setTab('plan')}>Open plan</button>
                  {selected.id !== 'root' && <button className="btn danger" onClick={() => removeScenario(selected.id)}>Delete</button>}
                </div>
              </div>
              <div className="card">
                <h3>Add a what-if</h3>
                <AddWhatIf state={{ technicians: dataset.technicians, machines: dataset.machines, nodes: enriched, limits: server.limits }} parent={selected} onCreate={createBranch} busy={!!saving} />
              </div>
              <div className="card">
                <h3>Edit with AI</h3>
                <div className="form">
                  <textarea placeholder={'e.g. "James also can\'t go to Northside Hospital, and Emma takes at most 3 jobs"'} value={aiText} onChange={(e) => setAiText(e.target.value)} />
                  <button className="btn discovery" disabled={!aiText.trim()} onClick={editWithAi}>Ask Rovo to branch from here</button>
                </div>
              </div>
            </div>
          </div>
          <div id="compare-scenarios"><CompareTable nodes={enriched} selectedId={selected.id} onSelect={(id) => { setSelectedId(id); }} /></div>
        </>
      )}

      {tab === 'team' && <TeamView dataset={dataset} historyCount={server.historyCount} />}

      {tab === 'setup' && <SetupView key={JSON.stringify([server.technicians, server.machines, server.settings])} server={server} onSaved={() => load(true)} notify={notify} />}

      {panelPerson && (
        <TechPanel
          key={`${panelPerson.id}-${selected.id}`}
          tech={panelPerson}
          baseRules={selected.id === 'root' ? root.rules : []}
          locations={locations}
          now={now}
          solveRules={(r) => goalSolver(selected.id === 'root' ? r : [...effectiveRules(nodes, selected.id), ...r])}
          currentPlan={plan}
          history={dataset.history}
          teamContext={server.teamContext}
          canEditToday={selected.id === 'root'}
          onApply={applyToday}
          onTryWhatIf={tryPersonWhatIf}
          onClose={() => setPanelTech(null)}
          busy={!!saving}
        />
      )}
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}

/** Short result text from an execute result or the saved last-execution record. */
function resultText(x) {
  const reassigned = x.reassigned != null ? x.reassigned : x.changed;
  const commented = x.commentedOnly || 0;
  return `${reassigned} ticket${reassigned === 1 ? '' : 's'} reassigned, ${commented} commented only`;
}

function Header({ right }) {
  return (
    <div className="header">
      <div className="brand" title="Team context in → a decision out → work moves forward.">
        <Logo />
        <span className="brand-name">Dispatch</span>
      </div>
      {right || null}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="skeleton">
      <div className="sk sk-hero" />
      <div className="sk-row">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="sk sk-card" />)}</div>
      <div className="sk sk-block" />
    </div>
  );
}

function Toast({ toast, onClose }) {
  if (!toast) return null;
  return (
    <div className={`toast ${toast.kind}`} role="status">
      <span>{toast.text}</span>
      <button className="btn subtle icon" onClick={onClose} aria-label="Dismiss">✕</button>
    </div>
  );
}

/** Shows whether Teamwork Graph context is feeding the plan. */
function TwgPill({ tc }) {
  if (!tc) return null;
  const people = tc.byTech ? Object.keys(tc.byTech).length : 0;
  const on = tc.ok && people > 0;
  return (
    <span className={`pill ${on ? 'on' : 'off'}`} title={tc.error || `Updated ${fmtDay(tc.fetchedAt)}`}>
      <span className="dot" />Teamwork Graph {on ? `· ${people} people` : '· unavailable'}
    </span>
  );
}

/** Experience on each machine type, learned from repair history. A matching aid, not a rating. */
function TeamView({ dataset, historyCount }) {
  const types = [...new Set(dataset.machines.map((m) => m.type))];
  const count = (techId, type) => dataset.history.filter((h) => h.techId === techId && h.machineType === type).length;
  const max = Math.max(1, ...dataset.technicians.flatMap((t) => types.map((ty) => count(t.id, ty))));
  return (
    <div className="card">
      <h3>Experience on each machine type</h3>
      <div className="muted" style={{ marginBottom: 12 }}>
        Learned from {historyCount} past repairs, and every completed work order adds to it. Dispatch uses this to match each job to people who know that machine.
      </div>
      <table className="grid exp">
        <thead><tr><th>Technician</th><th>Home site</th>{types.map((t) => <th key={t}>{t}</th>)}</tr></thead>
        <tbody>
          {dataset.technicians.map((t) => (
            <tr key={t.id}>
              <td><strong>{t.name}</strong>{!t.accountId && <div className="muted">demo person</div>}</td>
              <td>{t.location}</td>
              {types.map((type) => {
                const c = count(t.id, type);
                return (
                  <td key={type}>
                    {t.certs.includes(type) ? (
                      <div className="exp-cell"><div className="exp-bar" style={{ width: `${Math.max(8, (c / max) * 100)}%` }} /><span>{c}</span></div>
                    ) : <span className="muted" title="Not certified for this machine type">–</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
