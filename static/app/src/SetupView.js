import React, { useEffect, useMemo, useRef, useState } from 'react';
import { call, fmtDay } from './api';

const CRIT = ['critical', 'high', 'normal'];

/**
 * Setup: who the technicians are (linked Jira user, certifications, home site,
 * shift length), the machines (criticality, site) and where SLA due times come from.
 */
export default function SetupView({ server, onSaved, notify }) {
  const [techs, setTechs] = useState(() => server.technicians.map((t) => ({ ...t, shiftHours: t.shiftHours || 8 })));
  const [machines, setMachines] = useState(() => server.machines.map((m) => ({ ...m })));
  const [slaSource, setSlaSource] = useState(server.settings.slaSource);
  const [users, setUsers] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // Certifications are machine types, so the choices come from the machines in this data.
  const types = useMemo(() => [...new Set(server.machines.map((m) => m.type))].sort(), [server.machines]);
  const [techFilter, setTechFilter] = useState('');
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);
  const [machineFilter, setMachineFilter] = useState('');
  const sites = useMemo(() => [...new Set(server.machines.map((m) => m.location))].sort(), [server.machines]);

  // Saving reloads the data, which remounts this view: don't update state after that.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => { call('listAssignableUsers').then((u) => mounted.current && setUsers(u)).catch(() => mounted.current && setUsers([])); }, []);

  const dirty = JSON.stringify({ techs: techs.map(({ id, certs, location, shiftHours, accountId }) => ({ id, certs, location, shiftHours, accountId })), machines: machines.map(({ id, criticality, location }) => ({ id, criticality, location })), slaSource })
    !== JSON.stringify({ techs: server.technicians.map(({ id, certs, location, shiftHours, accountId }) => ({ id, certs, location, shiftHours: shiftHours || 8, accountId })), machines: server.machines.map(({ id, criticality, location }) => ({ id, criticality, location })), slaSource: server.settings.slaSource });

  // The filters only change what is listed: edits and Save always use the full lists.
  const q = techFilter.trim().toLowerCase();
  const visibleTechs = techs.filter((t) => (!q || t.name.toLowerCase().includes(q)) && (!onlyUnlinked || !t.accountId));
  const mq = machineFilter.trim().toLowerCase();
  const visibleMachines = machines.filter((m) => !mq || m.name.toLowerCase().includes(mq) || m.location.toLowerCase().includes(mq));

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
        <div className="setup-head">
          <h3>Technicians <span className="count">{visibleTechs.length === techs.length ? techs.length : `${visibleTechs.length} of ${techs.length}`}</span></h3>
          <div className="spacer" />
          <label className="check-inline"><input type="checkbox" checked={onlyUnlinked} onChange={(e) => setOnlyUnlinked(e.target.checked)} />Not linked only ({techs.filter((t) => !t.accountId).length})</label>
          <input className="input filter" type="search" placeholder="Filter by name" aria-label="Filter technicians by name" value={techFilter} onChange={(e) => setTechFilter(e.target.value)} />
        </div>
        <div className="muted" style={{ marginBottom: 8 }}>Link each technician to a person on this site so Execute can assign tickets to them. Certifications decide which machines they may work on.</div>
        <table className="grid setup-table">
          <thead><tr><th>Technician</th><th>Jira user</th><th>Certified for</th><th>Home site</th><th>Shift</th></tr></thead>
          <tbody>
            {visibleTechs.length === 0 && <tr><td colSpan={5} className="muted">No technician matches this filter.</td></tr>}
            {visibleTechs.map((t) => (
              <tr key={t.id}>
                <td><strong>{t.name}</strong>{!t.accountId && <div className="muted nowrap" title="Not linked to a Jira user: Execute only adds a comment to this person's tickets">not linked: comment only</div>}</td>
                <td>
                  <select className="input" value={t.accountId || ''} onChange={(e) => setTech(t.id, { accountId: e.target.value || null, name: e.target.value ? ((users || []).find((u) => u.accountId === e.target.value) || {}).displayName || t.name : t.name })}>
                    <option value="">Not linked</option>
                    {(users || []).map((u) => <option key={u.accountId} value={u.accountId}>{u.displayName}</option>)}
                    {users === null && t.accountId && <option value={t.accountId}>{t.name}</option>}
                  </select>
                </td>
                <td>
                  <div className="cert-grid">
                    {types.map((type) => (
                      <label key={type} className={`check-pill sm ${t.certs.includes(type) ? 'on' : ''}`}>
                        <input type="checkbox" checked={t.certs.includes(type)} onChange={() => toggleCert(t, type)} />{type}
                      </label>
                    ))}
                  </div>
                </td>
                <td>
                  <select className="input" value={t.location} onChange={(e) => setTech(t.id, { location: e.target.value })}>
                    {sites.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </td>
                <td><input className="input narrow" type="number" min={2} max={12} step={0.5} value={t.shiftHours} onChange={(e) => setTech(t.id, { shiftHours: e.target.value })} /> h</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="setup-head">
          <h3>Machines <span className="count">{visibleMachines.length === machines.length ? machines.length : `${visibleMachines.length} of ${machines.length}`}</span></h3>
          <div className="spacer" />
          <input className="input filter" type="search" placeholder="Filter by name or site" aria-label="Filter machines by name or site" value={machineFilter} onChange={(e) => setMachineFilter(e.target.value)} />
        </div>
        <div className="muted" style={{ marginBottom: 8 }}>Critical machines are always repaired first. Open work orders follow their machine's criticality.</div>
        <table className="grid setup-table">
          <thead><tr><th>Machine</th><th>Type</th><th>Criticality</th><th>Site</th></tr></thead>
          <tbody>
            {visibleMachines.length === 0 && <tr><td colSpan={4} className="muted">No machine matches this filter.</td></tr>}
            {visibleMachines.map((m) => (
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
                    {sites.map((b) => <option key={b} value={b}>{b}</option>)}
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
