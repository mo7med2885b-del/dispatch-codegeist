import React, { useCallback, useEffect, useState } from 'react';
import { call, askAgent, fmtDay } from './api';
import { PlanTable, Flags, ExecuteBar } from './PlanView';
import { TreeCanvas, AddWhatIf } from './ScenarioTree';
import { Logo, Hero, TeamCards, Timeline } from './Visuals';

/**
 * Dispatch: Teamwork context in -> a decision out -> work moves forward in Jira.
 * Tabs: Plan (today / selected scenario), What-if tree, Team experience.
 */
export default function App() {
  const [state, setState] = useState(null); // backend getState
  const [plan, setPlan] = useState(null); // runScenario result for the selected node
  const [selectedId, setSelectedId] = useState('root');
  const [tab, setTab] = useState('plan');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { kind, text }
  const [aiText, setAiText] = useState('');

  const load = useCallback(async (keepSelection = true, refresh = false) => {
    const s = await call('getState', { refresh });
    setState(s);
    if (!s.ready) return;
    const id = keepSelection && s.nodes.some((n) => n.id === selectedId) ? selectedId : 'root';
    setSelectedId(id);
    setPlan(await call('runScenario', { scenarioId: id }));
  }, [selectedId]);

  useEffect(() => {
    // Load once when the page opens.
    load().catch((e) => setMessage({ kind: 'error', text: e.message }));
  }, []);

  /** Run an action with a busy flag and a result banner. */
  const run = async (fn, successText) => {
    setBusy(true);
    setMessage(null);
    try {
      const out = await fn();
      if (successText) setMessage({ kind: 'success', text: typeof successText === 'function' ? successText(out) : successText });
      return out;
    } catch (e) {
      setMessage({ kind: 'error', text: e.message });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const select = async (id) => {
    setSelectedId(id);
    await run(async () => setPlan(await call('runScenario', { scenarioId: id })));
  };

  if (!state) {
    return <div className="app center">{message ? <div className="banner error">{message.text}</div> : <><span className="spinner" />Loading Dispatch…</>}</div>;
  }

  // ---------------------------------------------------------------- onboarding
  if (!state.ready) {
    return (
      <div className="app">
        <Header right={null} />
        {message && <div className={`banner ${message.kind}`}>{message.text}</div>}
        <div className="card onboard">
          <h3>Set up Dispatch in this service space</h3>
          <p>Dispatch re-plans maintenance work when someone is out or a machine fails. It uses your team's context (certifications, workload, SLA deadlines and repair history) to decide who should take each job, then applies the plan in Jira after you approve.</p>
          <p>Load the demo maintenance data to try it:</p>
          <ul>
            <li>20 open work orders are created as real tickets in this space.</li>
            <li>6 technicians are mapped to people on this site, with certifications and 4 months of repair history.</li>
            <li>10 machines in 3 buildings, with criticality levels.</li>
          </ul>
          <button className="btn primary" disabled={busy} onClick={() => run(async () => { const r = await call('seedDemo'); await load(false); return r; }, (r) => `Loaded: ${r.created} work orders, ${r.technicians} technicians (${r.mappedToUsers} mapped to people on this site).`)}>
            {busy && <span className="spinner" />}Load demo maintenance data
          </button>
        </div>
      </div>
    );
  }

  const nodes = state.nodes;
  const selected = nodes.find((n) => n.id === selectedId) || nodes[0];
  const root = nodes[0];
  const outIds = root.rules.filter((r) => r.type === 'techOut').map((r) => r.techId);
  // People out in the plan being shown (Today's + the selected what-if's own changes).
  const planOutIds = plan ? plan.rules.filter((r) => r.type === 'techOut').map((r) => r.techId) : outIds;

  const toggleOut = (techId) => run(async () => {
    const others = root.rules.filter((r) => !(r.type === 'techOut' && r.techId === techId));
    const rules = outIds.includes(techId) ? others : [...others, { type: 'techOut', techId }];
    await call('setTodayRules', { rules });
    setSelectedId('root');
    await load(false);
  });

  const execute = () => run(async () => {
    const res = await call('executeScenario', { scenarioId: selected.id });
    await load(false);
    return res;
  }, (res) => {
    const ok = res.results.filter((r) => r.ok).length;
    const failed = res.results.length - ok;
    return `Executed "${res.scenario}": ${ok} work orders updated in Jira${failed ? `, ${failed} failed` : ''}. Late jobs ${res.metrics.before.late} → ${res.metrics.after.late}.`;
  });

  const createScenario = (payload) => run(async () => {
    const node = await call('createScenario', payload);
    await load(true);
    await select(node.id);
  });

  const removeScenario = () => run(async () => {
    await call('deleteScenario', { scenarioId: selected.id });
    setSelectedId('root');
    await load(false);
  }, 'Scenario removed.');

  const editWithAi = async () => {
    const prompt = `In Dispatch, branch from the scenario "${selected.label}" (id ${selected.id}) and simulate: ${aiText.trim()}. Then summarize the plan.`;
    const opened = await askAgent(prompt);
    setMessage(opened
      ? { kind: 'info', text: 'Rovo is creating the branch. Click Refresh when it is done to see it in the tree.' }
      : { kind: 'warning', text: `Open Rovo chat, choose the Dispatch agent and paste: ${prompt}` });
  };

  return (
    <div className="app">
      <Header
        right={
          <div className="row">
            <TwgPill tc={state.teamContext} />
            <button className="btn discovery" onClick={() => askAgent('What does today\'s dispatch look like?')}>Ask Dispatch agent</button>
            <button className="btn" onClick={() => run(() => load(true, true))} disabled={busy}>{busy && <span className="spinner" />}Refresh</button>
          </div>
        }
      />
      {message && <div className={`banner ${message.kind}`}>{message.text}</div>}
      {state.lastExecution && (
        <div className="banner info">
          Last executed: <strong>{state.lastExecution.scenario}</strong> on {fmtDay(state.lastExecution.at)}. Late jobs {state.lastExecution.lateBefore} → {state.lastExecution.lateAfter}, {state.lastExecution.changed} work orders updated.
        </div>
      )}

      <div className="tabs">
        <button className={`tab ${tab === 'plan' ? 'active' : ''}`} onClick={() => setTab('plan')}>Plan</button>
        <button className={`tab ${tab === 'tree' ? 'active' : ''}`} onClick={() => setTab('tree')}>What-if tree ({nodes.length})</button>
        <button className={`tab ${tab === 'team' ? 'active' : ''}`} onClick={() => setTab('team')}>Team experience</button>
      </div>

      {tab === 'plan' && plan && (
        <>
          {selected.id !== 'root' && (
            <div className="banner info row">
              Showing what-if: <strong>{selected.label}</strong> ({selected.ruleLabels.join(', ')})
              <div className="spacer" />
              <button className="btn subtle" onClick={() => select('root')}>Back to Today</button>
            </div>
          )}
          <Hero plan={plan} outNames={state.technicians.filter((t) => planOutIds.includes(t.id)).map((t) => t.name)} />
          {selected.id === 'root' && <div className="muted" style={{ marginBottom: 8 }}>Click a technician to mark them out today. Dispatch re-plans instantly.</div>}
          <TeamCards technicians={state.technicians} plan={plan} teamContext={state.teamContext} outIds={planOutIds} onToggle={toggleOut} editable={selected.id === 'root'} busy={busy} />
          <Flags flags={plan.flags} />
          <ExecuteBar plan={plan} onExecute={execute} busy={busy} />
          <Timeline plan={plan} technicians={state.technicians} outIds={planOutIds} />
          <PlanTable plan={plan} technicians={state.technicians} />
        </>
      )}

      {tab === 'tree' && (
        <div className="tree-layout">
          <TreeCanvas nodes={nodes} selectedId={selected.id} onSelect={select} />
          <div>
            <div className="card">
              <h3>{selected.label}</h3>
              <div className="muted">{selected.id === 'root' ? 'Today, with the real-world changes you set on the Plan tab.' : `Created by ${selected.createdBy === 'rovo' ? 'Rovo' : 'you'}`}</div>
              {selected.ruleLabels.length > 0 && <ul className="flags" style={{ marginTop: 8 }}>{selected.ruleLabels.map((l) => <li key={l}>{l}</li>)}</ul>}
              <div style={{ marginTop: 8 }}>
                Late jobs <strong>{selected.metrics.before.late} → {selected.metrics.after.late}</strong>, critical {selected.metrics.before.criticalLate} → {selected.metrics.after.criticalLate}, {selected.metrics.after.moved} moved
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn primary" onClick={() => setTab('plan')}>Open plan</button>
                {selected.id !== 'root' && <button className="btn danger" onClick={removeScenario} disabled={busy}>Delete</button>}
              </div>
            </div>
            <div className="card">
              <h3>Add a what-if</h3>
              <AddWhatIf state={state} parent={selected} onCreate={createScenario} busy={busy} />
            </div>
            <div className="card">
              <h3>Edit with AI</h3>
              <div className="form">
                <textarea placeholder={'e.g. "Omar also can\'t go to Building B, and Sara can take at most 3 jobs"'} value={aiText} onChange={(e) => setAiText(e.target.value)} />
                <button className="btn discovery" disabled={!aiText.trim()} onClick={editWithAi}>Ask Rovo to branch from here</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'team' && <TeamView state={state} />}
    </div>
  );
}

function Header({ right }) {
  return (
    <div className="header">
      <div className="brand">
        <Logo />
        <div>
          <h1>Dispatch</h1>
          <div className="tagline">Team context in → a decision out → work moves forward.</div>
        </div>
      </div>
      {right}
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
function TeamView({ state }) {
  const types = [...new Set(state.machines.map((m) => m.type))];
  const count = (techId, type) => state.history.filter((h) => h.techId === techId && h.machineType === type).length;
  return (
    <div className="card">
      <h3>Experience on each machine type</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        Learned from {state.historyCount} past repairs (completed work orders keep adding to it). Dispatch uses this to match each job to the people who know that machine. It is a matching aid, not a rating.
      </div>
      <table className="grid">
        <thead><tr><th>Technician</th><th>Home building</th>{types.map((t) => <th key={t}>{t}</th>)}</tr></thead>
        <tbody>
          {state.technicians.map((t) => (
            <tr key={t.id}>
              <td><strong>{t.name}</strong>{!t.accountId && <div className="muted">demo person (not a site user)</div>}</td>
              <td>{t.location}</td>
              {types.map((type) => (
                <td key={type}>
                  {t.certs.includes(type) ? <><span className="lozenge ok">certified</span><div className="muted">{count(t.id, type)} repairs</div></> : <span className="muted">-</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
