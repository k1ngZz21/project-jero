import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { isDispatcher } from '../App.jsx';
import IncidentMap from './IncidentMap.jsx';
import TxLog from './TxLog.jsx';

function Recommendations({ incident, onAssigned }) {
  const [rec, setRec] = useState(null);
  const [resources, setResources] = useState([]);
  const [qty, setQty] = useState({});
  const [result, setResult] = useState(null);
  const load = useCallback(() => {
    api(`/api/incidents/${incident.id}/recommendations`).then((r) => {
      setRec(r);
      setQty(Object.fromEntries(r.resource_check.filter((c) => c.resource_id).map((c) => [c.resource_id, Math.min(c.quantity, c.available)])));
    });
    api('/api/resources').then(setResources);
  }, [incident.id]);
  useEffect(load, [load]);

  const assign = async (responderId) => {
    const reserve = Object.entries(qty).filter(([, q]) => q > 0).map(([resource_id, quantity]) => ({ resource_id, quantity: Number(quantity) }));
    try {
      setResult(await api('/api/assignments', { method: 'POST', body: { incident_id: incident.id, responder_id: responderId, resources: reserve } }));
    } catch (e) {
      setResult(e.data?.detail?.log ? e.data.detail : { status: 'aborted', error: e.message, log: [] });
    }
    load();
    onAssigned();
  };

  if (!rec) return null;
  return (
    <section className="panel">
      <h2>Recommended responders</h2>
      <div className="alert info">{rec.notice}</div>
      <p className="muted">Required skills: {rec.required_skills.map((s) => <span key={s} className="chip">{s}</span>)}</p>
      <h3>Resources to reserve with the assignment</h3>
      <table>
        <thead><tr><th>Resource</th><th>Available</th><th>Reserve</th></tr></thead>
        <tbody>{resources.map((r) => (
          <tr key={r.id}><td>{r.name} <span className="muted">({r.station})</span></td><td className="mono">{r.available}/{r.total}</td>
            <td><input type="number" min={0} max={20} style={{ width: 70 }} value={qty[r.id] || 0}
              onChange={(e) => setQty({ ...qty, [r.id]: Number(e.target.value) })} /></td></tr>
        ))}</tbody>
      </table>
      <div style={{ marginTop: '1rem' }}>
        {rec.recommended.map((r, idx) => (
          <div key={r.responder.id} className="rec">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <b>#{idx + 1} {r.responder.name}</b> <span className="muted">{r.responder.unit} · level {r.responder.level} · {r.distance_km} km</span>
                <div>{r.matched_skills.map((s) => <span key={s} className="chip">{s}</span>)}{r.missing_skills.map((s) => <span key={s} className="chip miss">no {s}</span>)}</div>
              </div>
              <div className="row" style={{ alignItems: 'center' }}>
                <span className="score">{r.score}</span>
                <button className="go" onClick={() => assign(r.responder.id)}>Assign</button>
              </div>
            </div>
            <div className="row" style={{ gap: '1rem', marginTop: '.4rem' }}>
              {Object.entries(r.breakdown).map(([k, v]) => (
                <div key={k} style={{ flex: 1, minWidth: 110 }}>
                  <div className="muted">{k.replace('_', ' ')} {v}/{rec.weights[k]}</div>
                  <div className="meter"><span style={{ width: `${(v / rec.weights[k]) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          </div>
        ))}
        {rec.unavailable.length > 0 && <p className="muted">Not available: {rec.unavailable.map((u) => `${u.responder.name} (${u.reason})`).join(', ')}</p>}
      </div>
      {result && (
        <div style={{ marginTop: '1rem' }}>
          <h3>Assignment transaction <span className={`st ${result.status}`}>{result.status}</span></h3>
          {result.error && <div className="alert error">{result.error}</div>}
          <TxLog steps={result.log} />
        </div>
      )}
    </section>
  );
}

export default function IncidentDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [inc, setInc] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api(`/api/incidents/${id}`).then(setInc).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  const setStatus = async (status) => {
    try { await api(`/api/incidents/${id}`, { method: 'PATCH', body: { status } }); load(); } catch (e) { setError(e.message); }
  };
  const closeAssignment = async (aid, status) => {
    try { await api(`/api/assignments/${aid}`, { method: 'PATCH', body: { status } }); load(); } catch (e) { setError(e.message); }
  };

  if (!inc) return error ? <div className="alert error">{error}</div> : <p className="muted">Loading…</p>;
  const open = !['resolved', 'cancelled'].includes(inc.status);
  return (
    <>
      <div className="row" style={{ alignItems: 'center' }}>
        <span className={`prio ${inc.priority}`}>{inc.priority}</span>
        <h1 style={{ margin: 0 }}>{inc.title}</h1>
        <span className={`st ${inc.status}`}>{inc.status.replace('_', ' ')}</span>
      </div>
      {error && <div className="alert error" style={{ marginTop: '1rem' }}>{error}</div>}
      <div className="split" style={{ marginTop: '1rem' }}>
        <section className="panel">
          <p>{inc.description}</p>
          <table><tbody>
            <tr><th>Category</th><td>{inc.category.replace('_', ' ')}</td></tr>
            <tr><th>Location</th><td>{inc.location.address} <span className="muted mono">({inc.location.lat}, {inc.location.lng})</span></td></tr>
            <tr><th>People affected</th><td>{inc.people_affected}</td></tr>
            <tr><th>Needs</th><td>{inc.required_resources.map((r) => <span key={r.type} className="chip">{r.quantity}× {r.type}</span>)}</td></tr>
            <tr><th>Reported by</th><td>{inc.reported_by} · {new Date(inc.created_at).toLocaleString()}</td></tr>
          </tbody></table>
          {isDispatcher(user) && open && (
            <div className="row" style={{ marginTop: '1rem' }}>
              <button className="ghost" onClick={() => setStatus('in_progress')}>Mark in progress</button>
              <button className="go" onClick={() => setStatus('resolved')}>Resolve</button>
              <button className="ghost" onClick={() => setStatus('cancelled')}>Cancel</button>
            </div>
          )}
        </section>
        <section className="panel"><IncidentMap incidents={[inc]} center={[inc.location.lat, inc.location.lng]} small /></section>
      </div>
      <section className="panel">
        <h2>Assignments</h2>
        <table>
          <thead><tr><th>Responder</th><th>Resources</th><th>By</th><th>Status</th><th /></tr></thead>
          <tbody>{inc.assignments.map((a) => (
            <tr key={a.id}><td>{a.responder.name}<div className="muted">{a.responder.unit}</div></td>
              <td>{a.resources.map((r) => <span key={r.resource_id} className="chip">{r.quantity}× {r.name}</span>)}</td>
              <td>{a.assigned_by}</td><td><span className={`st ${a.status}`}>{a.status}</span></td>
              <td>{a.status === 'active' && isDispatcher(user) && <>
                <button className="go" onClick={() => closeAssignment(a.id, 'completed')}>Complete</button>{' '}
                <button className="ghost" onClick={() => closeAssignment(a.id, 'cancelled')}>Cancel</button></>}</td></tr>
          ))}</tbody>
        </table>
        {!inc.assignments.length && <p className="muted">No responders assigned yet.</p>}
      </section>
      {isDispatcher(user) && open && <Recommendations incident={inc} onAssigned={load} />}
      <section className="panel">
        <h2>Incident history</h2>
        <table><tbody>{inc.logs.map((l) => (
          <tr key={l.id}><td className="mono">{new Date(l.at).toLocaleString()}</td><td>{l.action.replace('_', ' ')}</td><td>{l.actor}</td><td>{l.details}</td></tr>
        ))}</tbody></table>
      </section>
    </>
  );
}
