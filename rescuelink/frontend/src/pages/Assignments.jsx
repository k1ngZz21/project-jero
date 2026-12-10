import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { isDispatcher } from '../App.jsx';

export default function Assignments() {
  const { user } = useAuth();
  const [status, setStatus] = useState('active');
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const load = () => api(`/api/assignments${status ? `?status=${status}` : ''}`).then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = async (id, s) => {
    try { await api(`/api/assignments/${id}`, { method: 'PATCH', body: { status: s } }); load(); } catch (e) { setError(e.message); }
  };

  return (
    <>
      <h1>Assignments</h1>
      <div className="row" style={{ marginBottom: '1rem' }}>
        {['active', 'completed', 'cancelled', ''].map((s) => (
          <button key={s || 'all'} className={status === s ? '' : 'ghost'} onClick={() => setStatus(s)}>{s || 'all'}</button>
        ))}
      </div>
      {error && <div className="alert error">{error}</div>}
      <div className="panel">
        <table>
          <thead><tr><th>Incident</th><th>Responder</th><th>Reserved</th><th>Assigned</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id}>
              <td><span className={`prio ${a.incident.priority}`}>{a.incident.priority}</span> <Link to={`/incidents/${a.incident.id}`}>{a.incident.title}</Link></td>
              <td>{a.responder.name}<div className="muted">{a.responder.unit}</div></td>
              <td>{a.resources.map((r) => <span key={r.resource_id} className="chip">{r.quantity}× {r.name}</span>)}</td>
              <td>{new Date(a.created_at).toLocaleString()}<div className="muted">{a.assigned_by}</div></td>
              <td><span className={`st ${a.status}`}>{a.status}</span></td>
              <td>{a.status === 'active' && isDispatcher(user) && <>
                <button className="go" onClick={() => close(a.id, 'completed')}>Complete</button>{' '}
                <button className="ghost" onClick={() => close(a.id, 'cancelled')}>Cancel</button></>}</td>
            </tr>
          ))}</tbody>
        </table>
        {!rows.length && <p className="muted">None.</p>}
      </div>
    </>
  );
}
