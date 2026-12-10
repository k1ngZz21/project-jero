import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import IncidentMap from './IncidentMap.jsx';

export function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}

export default function Dashboard() {
  const nav = useNavigate();
  const [stats, setStats] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [responders, setResponders] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => Promise.all([api('/api/stats'), api('/api/incidents?status=open'), api('/api/responders')])
      .then(([s, i, r]) => { setStats(s); setIncidents(i); setResponders(r); setError(''); })
      .catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);

  return (
    <>
      <h1>Operations board</h1>
      {error && <div className="alert error">{error}</div>}
      {stats && (
        <div className="kpis">
          <div className="kpi alert"><b>{stats.open_incidents}</b>open incidents</div>
          <div className="kpi alert"><b>{stats.open_by_priority.critical || 0}</b>critical</div>
          <div className="kpi"><b>{stats.responders_available}</b>responders available</div>
          <div className="kpi"><b>{stats.responders_assigned}</b>responders deployed</div>
          <div className="kpi"><b>{stats.active_assignments}</b>active assignments</div>
          <div className="kpi"><b>{stats.resolved_incidents}</b>resolved</div>
        </div>
      )}
      <div className="split wide">
        <section className="panel">
          <h2>Live map</h2>
          <IncidentMap incidents={incidents} responders={responders} />
          <p className="muted">Circles: incidents by priority. Small dots: responders (blue = available).</p>
        </section>
        <section className="panel">
          <h2>Open incidents by priority</h2>
          <table>
            <tbody>
              {incidents.map((i) => (
                <tr key={i.id} className="click" onClick={() => nav(`/incidents/${i.id}`)}>
                  <td><span className={`prio ${i.priority}`}>{i.priority}</span></td>
                  <td><b>{i.title}</b><div className="muted">{i.location.address} · {ago(i.created_at)}</div></td>
                  <td><span className={`st ${i.status}`}>{i.status.replace('_', ' ')}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!incidents.length && <p className="muted">No open incidents.</p>}
        </section>
      </div>
    </>
  );
}
