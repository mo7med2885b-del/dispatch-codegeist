import React, { useEffect, useMemo, useRef, useState } from 'react';
import { call, fmtDay } from './api';

const TYPES = ['pump', 'compressor', 'conveyor', 'hvac', 'electrical', 'forklift'];
const CRIT = ['critical', 'high', 'normal'];

/**
 * Setup: who the technicians are (linked Jira user, certifications, home building,
 * shift length), the machines (criticality, building) and where SLA due times come from.
 */
export default function SetupView({ server, onSaved, notify }) {
  const [techs, setTechs] = useState(() => server.technicians.map((t) => ({ ...t, shiftHours: t.shiftHours || 8 })));
  const [machines, setMachines] = useState(() => server.machines.map((m) => ({ ...m })));
  const [slaSource, setSlaSource] = useState(server.settings.slaSource);
  const [users, setUsers] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const buildings = useMemo(() => [...new Set(server.machines.map((m) => m.location))].sort(), [server.machines]);

  // Saving reloads the data, which remounts this view: don't update state after that.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => { call('listAssignableUsers').then((u) => mounted.current && setUsers(u)).catch(() => mounted.current && setUsers([])); }, []);

  const dirty = JSON.stringify({ techs: techs.map(({ id, certs, location, shiftHours, accountId }) => ({ id, certs, location, shiftHours, accountId })), machines: machines.map(({ id, criticality, location }) => ({ id, criticality, location })), slaSource })
    !== JSON.stringify({ techs: server.technicians.map(({ id, certs, location, shiftHours, accountId }) => ({ id, certs, location, shiftHours: shiftHours || 8, accountId })), machines: server.machines.map(({ id, criticality, location }) => ({ id, criticality, location })), slaSource: server.settings.slaSource });

  const setTech = (id, patch) => setTechs((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const toggleCert = (t, type) => setTech(t.id, { certs: t.certs.includes(type) ? t.certs.filter((c) => c !== type) : [...t.certs, type] });
  const setMachine = (id, patch) => setMachines((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)));

  const save = async () => {
    setSaving(true);
    try {
      await call('updateSetup', {
        technicians: techs.map(({ id, certs, location, shiftHours, accountId }) => ({ id, certs, location, shiftHours: Number(shiftHours), accountId: accountId || null })),
        machines: machines.map(({ id, criticality, location }) => ({ id, criticality, location })),
        settings: { slaSource },
      });
      await onSaved();
      notify('success', 'Setup saved. The plan uses the new settings.');
    } catch (e) { notify('error', e.message, 0); } finally { if (mounted.current) setSaving(false); }
  };

  const reset = async () => {
    setSaving(true);
    try { await call('resetDemo'); await onSaved(); notify('info', 'Dispatch data removed from this space. The tickets in Jira were not changed.'); } catch (e) { notify('error', e.message, 0); } finally { if (mounted.current) { setSaving(false); setConfirmReset(false); } }
  };

  return (
    <>
      <div className="setup-bar">
        <span className="muted">{dirty ? 'You have unsaved changes.' : 'Everything is saved.'}</span>
        <div className="spacer" />
        <button className="btn subtle" disabled={!dirty || saving} onClick={() => { setTechs(server.technicians.map((t) => ({ ...t, shiftHours: t.shiftHours || 8 }))); setMachines(server.machines.map((m) => ({ ...m }))); setSlaSource(server.settings.slaSource); }}>Discard</button>
        <button className="btn primary" disabled={!dirty || saving} onClick={save}>{saving && <span className="spinner" />}Save setup</button>
      </div>

      <div className="card">
        <h3>Technicians</h3>
        <div className="muted" style={{ marginBottom: 8 }}>Link each technician to a person on this site so Execute can assign tickets to them. Certifications decide which machines they may work on.</div>
        <table className="grid">
          <thead><tr><th>Technician</th><th>Jira user</th><th>Certified for</th><th>Home</th><th>Shift</th></tr></thead>
          <tbody>
            {techs.map((t) => (
              <tr key={t.id}>
                <td><strong>{t.name}</strong>{!t.accountId && <div className="muted">not linked: tickets can't be assigned</div>}</td>
                <td>
                  <select className="input" value={t.accountId || ''} onChange={(e) => setTech(t.id, { accountId: e.target.value || null, name: e.target.value ? ((users || []).find((u) => u.accountId === e.target.value) || {}).displayName || t.name : t.name })}>
                    <option value="">Not linked</option>
                    {(users || []).map((u) => <option key={u.accountId} value={u.accountId}>{u.displayName}</option>)}
                    {users === null && t.accountId && <option value={t.accountId}>{t.name}</option>}
                  </select>
                </td>
                <td>
                  <div className="cert-grid">
                    {TYPES.map((type) => (
                      <label key={type} className={`check-pill sm ${t.certs.includes(type) ? 'on' : ''}`}>
                        <input type="checkbox" checked={t.certs.includes(type)} onChange={() => toggleCert(t, type)} />{type}
                      </label>
                    ))}
                  </div>
                </td>
                <td>
                  <select className="input" value={t.location} onChange={(e) => setTech(t.id, { location: e.target.value })}>
                    {buildings.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </td>
                <td><input className="input narrow" type="number" min={2} max={12} step={0.5} value={t.shiftHours} onChange={(e) => setTech(t.id, { shiftHours: e.target.value })} /> h</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3>Machines</h3>
        <div className="muted" style={{ marginBottom: 8 }}>Critical machines are always repaired first. Open work orders follow their machine's criticality.</div>
        <table className="grid">
          <thead><tr><th>Machine</th><th>Type</th><th>Criticality</th><th>Building</th></tr></thead>
          <tbody>
            {machines.map((m) => (
              <tr key={m.id}>
                <td><strong>{m.name}</strong></td>
                <td>{m.type}</td>
                <td>
                  <select className="input" value={m.criticality} onChange={(e) => setMachine(m.id, { criticality: e.target.value })}>
                    {CRIT.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </td>
                <td>
                  <select className="input" value={m.location} onChange={(e) => setMachine(m.id, { location: e.target.value })}>
                    {buildings.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3>SLA due times</h3>
        <div className="segmented">
          <button className={`seg ${slaSource === 'demo' ? 'on' : ''}`} onClick={() => setSlaSource('demo')}>Demo due times</button>
          <button className={`seg ${slaSource === 'jsm' ? 'on' : ''}`} onClick={() => setSlaSource('jsm')}>Live JSM SLAs</button>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {slaSource === 'jsm'
            ? `Uses each ticket's running JSM SLA (time to resolution) as its deadline; tickets without a running SLA keep their demo time.${server.sla.fetchedAt ? ` Last read ${fmtDay(server.sla.fetchedAt)}: ${server.sla.found} tickets with a live SLA.` : ''}`
            : 'Uses the due times created with the demo data, so the demo story is the same on every site.'}
        </div>
      </div>

      <div className="card danger-zone">
        <h3>Reset</h3>
        <div className="row">
          <span className="muted">Remove Dispatch's data (technicians, machines, scenarios) from this space. Tickets in Jira stay as they are.</span>
          <div className="spacer" />
          {confirmReset ? (
            <>
              <strong>Remove Dispatch data?</strong>
              <button className="btn danger" onClick={reset} disabled={saving}>Yes, remove</button>
              <button className="btn subtle" onClick={() => setConfirmReset(false)}>Cancel</button>
            </>
          ) : <button className="btn danger" onClick={() => setConfirmReset(true)}>Reset Dispatch data</button>}
        </div>
      </div>
    </>
  );
}
