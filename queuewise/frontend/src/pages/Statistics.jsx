import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Statistics() {
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api(`/api/statistics?date=${date}`).then(setS).then(() => setError('')).catch((e) => setError(e.message)); }, [date]);
  if (error) return <div className="alert error">{error}</div>;
  if (!s) return <p className="muted">Loading…</p>;
  const max = Math.max(1, ...s.last_7_days.map((d) => d.issued));
  return (
    <>
      <div className="row" style={{ alignItems: 'center', marginBottom: '1rem' }}>
        <h1 style={{ margin: 0 }}>Daily service statistics</h1>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="grid" style={{ marginBottom: '1.2rem' }}>
        {[['Issued', s.totals.tickets_issued], ['Served', s.totals.tickets_served], ['Skipped', s.totals.tickets_skipped], ['Cancelled', s.totals.tickets_cancelled]]
          .map(([l, v]) => <div className="card" key={l}><div className="muted">{l}</div><div style={{ fontSize: '2.2rem', fontWeight: 800 }}>{v}</div></div>)}
      </div>
      <div className="split">
        <section className="card">
          <h2>Per service</h2>
          <table>
            <thead><tr><th>Service</th><th>Issued</th><th>Served</th><th>Skipped</th><th>Cancelled</th><th>Avg wait</th><th>Avg service</th></tr></thead>
            <tbody>{s.per_category.map((r) => (
              <tr key={r.code}><td><b>{r.code}</b> {r.name}</td><td>{r.tickets_issued}</td><td>{r.tickets_served}</td>
                <td>{r.tickets_skipped}</td><td>{r.tickets_cancelled}</td>
                <td>{r.avg_wait_minutes ?? '—'} min</td><td>{r.avg_service_minutes ?? '—'} min</td></tr>
            ))}</tbody>
          </table>
          {!s.per_category.length && <p className="muted">No activity on this date.</p>}
        </section>
        <section className="card">
          <h2>Tickets issued, last 7 active days</h2>
          <div className="bars" style={{ marginTop: '1.6rem' }}>
            {[...s.last_7_days].reverse().map((d) => (
              <div key={d.service_date} style={{ height: `${(d.issued / max) * 100}%` }} title={`${d.service_date}: ${d.issued} issued, ${d.served} served`}>
                <span>{d.issued}</span>
              </div>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            {[...s.last_7_days].reverse().map((d) => <span key={d.service_date} className="muted" style={{ flex: 1, textAlign: 'center' }}>{d.service_date.slice(5)}</span>)}
          </div>
        </section>
      </div>
    </>
  );
}
