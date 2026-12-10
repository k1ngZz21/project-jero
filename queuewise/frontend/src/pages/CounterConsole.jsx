import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import TxLog from './TxLog.jsx';

export default function CounterConsole() {
  const [counters, setCounters] = useState([]);
  const [counterId, setCounterId] = useState(() => Number(localStorage.getItem('qw_counter')) || 1);
  const [tickets, setTickets] = useState([]);
  const [last, setLast] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => Promise.all([api('/api/counters'), api('/api/tickets')])
    .then(([c, t]) => { setCounters(c); setTickets(t); })
    .catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const counter = counters.find((c) => c.id === counterId);
  const current = tickets.find((t) => t.id === counter?.current_ticket_id);

  const choose = (id) => { setCounterId(id); localStorage.setItem('qw_counter', id); };
  const serveNext = async () => {
    setError('');
    try { setLast(await api(`/api/counters/${counterId}/serve-next`, { method: 'POST' })); }
    catch (e) { setLast(e.data?.detail?.log ? e.data.detail : null); setError(e.message); }
    load();
  };
  const act = async (id, action) => {
    setError('');
    try { await api(`/api/tickets/${id}/${action}`, { method: 'POST' }); } catch (e) { setError(e.message); }
    load();
  };
  const setStatus = async (status) => {
    try { await api(`/api/counters/${counterId}`, { method: 'PATCH', body: { status } }); } catch (e) { setError(e.message); }
    load();
  };

  const mine = (t) => !counter?.category_id || t.category_id === counter.category_id;
  const waiting = tickets.filter((t) => t.status === 'waiting' && mine(t)).sort((a, b) => a.issued_at.localeCompare(b.issued_at));
  const skipped = tickets.filter((t) => t.status === 'skipped' && mine(t));

  return (
    <>
      <div className="row" style={{ alignItems: 'center', marginBottom: '1rem' }}>
        <h1 style={{ margin: 0 }}>Counter console</h1>
        <select value={counterId} onChange={(e) => choose(Number(e.target.value))}>
          {counters.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.category || 'all services'}</option>)}
        </select>
        {counter && <span className={`pill ${counter.status}`}>{counter.status}</span>}
        {counter && <button className="light" onClick={() => setStatus(counter.status === 'open' ? 'closed' : 'open')}>
          {counter.status === 'open' ? 'Close counter' : 'Open counter'}</button>}
      </div>
      {error && <div className="alert error">{error}</div>}
      <div className="split">
        <section className="card" style={{ textAlign: 'center' }}>
          <div className="muted">Now serving at {counter?.name}</div>
          <div className="big">{current?.ticket_number || '—'}</div>
          {current && <p><span className={`pill ${current.queue_type}`}>{current.queue_type}</span> {current.customer_name} · recalled {current.recall_count}×</p>}
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="huge mint" disabled={counter?.status !== 'open'} onClick={serveNext}>Serve next</button>
          </div>
          {current && (
            <div className="row" style={{ justifyContent: 'center', marginTop: '1rem' }}>
              <button className="light" onClick={() => act(current.id, 'recall')}>Recall (announce again)</button>
              <button className="gold" onClick={() => act(current.id, 'skip')}>Skip (no-show)</button>
              <button onClick={() => act(current.id, 'complete')}>Finish</button>
            </div>
          )}
          {last && (
            <div style={{ textAlign: 'left', marginTop: '1rem' }}>
              {last.reason && <div className="alert info">{last.reason}</div>}
              <TxLog steps={last.log} />
            </div>
          )}
        </section>
        <section className="card">
          <h2>Waiting for this counter ({waiting.length})</h2>
          <table>
            <thead><tr><th>Ticket</th><th>Lane</th><th>Issued</th><th /></tr></thead>
            <tbody>{waiting.map((t) => (
              <tr key={t.id}><td><b>{t.ticket_number}</b> <span className="muted">{t.customer_name}</span></td>
                <td><span className={`pill ${t.queue_type}`}>{t.queue_type}</span></td>
                <td>{t.issued_at.slice(11, 16)}</td>
                <td><button className="light" onClick={() => act(t.id, 'cancel')}>Cancel</button></td></tr>
            ))}</tbody>
          </table>
          <h2 style={{ marginTop: '1.2rem' }}>Skipped ({skipped.length})</h2>
          <table><tbody>{skipped.map((t) => (
            <tr key={t.id}><td><b>{t.ticket_number}</b> <span className="muted">{t.customer_name}</span></td>
              <td><button className="light" onClick={() => act(t.id, 'recall')}>Recall to queue</button>{' '}
                <button className="red" onClick={() => act(t.id, 'cancel')}>Cancel</button></td></tr>
          ))}</tbody></table>
        </section>
      </div>
    </>
  );
}
