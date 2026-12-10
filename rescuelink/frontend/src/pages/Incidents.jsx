import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { ago } from './Dashboard.jsx';

export default function Incidents() {
  const nav = useNavigate();
  const [filters, setFilters] = useState({ status: 'open', priority: '', category: '' });
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    const p = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    api(`/api/incidents?${p}`).then(setRows).then(() => setError('')).catch((e) => setError(e.message));
  }, [filters]);
  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });
  return (
    <>
      <h1>Incidents</h1>
      <div className="panel row">
        <label>Status<select value={filters.status} onChange={set('status')}>
          {['', 'open', 'reported', 'assigned', 'in_progress', 'resolved', 'cancelled'].map((s) => <option key={s} value={s}>{s || 'all (history)'}</option>)}
        </select></label>
        <label>Priority<select value={filters.priority} onChange={set('priority')}>
          {['', 'critical', 'high', 'medium', 'low'].map((s) => <option key={s} value={s}>{s || 'all'}</option>)}
        </select></label>
        <label>Category<select value={filters.category} onChange={set('category')}>
          {['', 'fire', 'medical', 'flood', 'earthquake', 'road_accident', 'rescue', 'other'].map((s) => <option key={s} value={s}>{s || 'all'}</option>)}
        </select></label>
      </div>
      {error && <div className="alert error">{error}</div>}
      <div className="panel">
        <table>
          <thead><tr><th>Priority</th><th>Incident</th><th>Category</th><th>People</th><th>Reported</th><th>Status</th></tr></thead>
          <tbody>{rows.map((i) => (
            <tr key={i.id} className="click" onClick={() => nav(`/incidents/${i.id}`)}>
              <td><span className={`prio ${i.priority}`}>{i.priority}</span></td>
              <td><b>{i.title}</b><div className="muted">{i.location.address}</div></td>
              <td>{i.category.replace('_', ' ')}</td><td>{i.people_affected}</td>
              <td>{ago(i.created_at)}<div className="muted">{i.reported_by}</div></td>
              <td><span className={`st ${i.status}`}>{i.status.replace('_', ' ')}</span></td>
            </tr>
          ))}</tbody>
        </table>
        {!rows.length && <p className="muted">No incidents match.</p>}
      </div>
    </>
  );
}
