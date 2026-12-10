import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';

export default function History() {
  const [h, setH] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/api/history').then(setH).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const closeLost = async (id) => { await api(`/api/lost/${id}`, { method: 'PATCH', body: { status: 'closed' } }); load(); };
  const withdraw = async (id) => {
    try { await api(`/api/claims/${id}`, { method: 'DELETE' }); load(); } catch (e) { setError(e.message); }
  };

  if (error) return <div className="alert error">{error}</div>;
  if (!h) return <p className="muted">Loading…</p>;
  return (
    <>
      <h1>My reporting history</h1>
      <section className="panel">
        <h2>Lost reports</h2>
        <table>
          <thead><tr><th>#</th><th>Item</th><th>Date lost</th><th>Status</th><th /></tr></thead>
          <tbody>{h.lost.map((l) => (
            <tr key={l.id}><td>{l.id}</td><td><Link to={`/items/lost/${l.id}`}>{l.title}</Link></td><td>{l.date_lost}</td>
              <td><span className={`badge ${l.status}`}>{l.status}</span></td>
              <td>{l.status === 'open' && <button className="secondary" onClick={() => closeLost(l.id)}>Close</button>}</td></tr>
          ))}</tbody>
        </table>
      </section>
      <section className="panel">
        <h2>Found reports</h2>
        <table>
          <thead><tr><th>#</th><th>Item</th><th>Date found</th><th>Private detail</th><th>Status</th></tr></thead>
          <tbody>{h.found.map((f) => (
            <tr key={f.id}><td>{f.id}</td><td><Link to={`/items/found/${f.id}`}>{f.title}</Link></td><td>{f.date_found}</td>
              <td>{f.hidden_details || '—'}</td><td><span className={`badge ${f.status}`}>{f.status.replace('_', ' ')}</span></td></tr>
          ))}</tbody>
        </table>
      </section>
      <section className="panel">
        <h2>My claims</h2>
        <table>
          <thead><tr><th>#</th><th>Item</th><th>Submitted</th><th>Status</th><th>Note</th><th /></tr></thead>
          <tbody>{h.claims.map((c) => (
            <tr key={c.id}><td>{c.id}</td><td><Link to={`/items/found/${c.found_item_id}`}>{c.item_title}</Link></td>
              <td>{c.created_at?.replace('T', ' ')}</td><td><span className={`badge ${c.status}`}>{c.status}</span></td>
              <td>{c.review_note || '—'}</td>
              <td>{c.status === 'pending' && <button className="secondary" onClick={() => withdraw(c.id)}>Withdraw</button>}</td></tr>
          ))}</tbody>
        </table>
      </section>
    </>
  );
}
