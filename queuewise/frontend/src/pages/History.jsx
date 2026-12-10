import { useEffect, useState } from 'react';
import { api } from '../api.js';

const today = () => new Date().toLocaleDateString('en-CA');

export default function History() {
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api(`/api/history?date=${date}`), api(`/api/tickets?date=${date}`)])
      .then(([h, t]) => { setRows(h); setTickets(t); setError(''); }).catch((e) => setError(e.message));
  }, [date]);
  return (
    <>
      <div className="row" style={{ alignItems: 'center', marginBottom: '1rem' }}>
        <h1 style={{ margin: 0 }}>Queue history</h1>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {error && <div className="alert error">{error}</div>}
      <div className="split">
        <section className="card">
          <h2>Tickets ({tickets.length})</h2>
          <table>
            <thead><tr><th>Ticket</th><th>Customer</th><th>Lane</th><th>Issued</th><th>Called</th><th>Status</th></tr></thead>
            <tbody>{tickets.map((t) => (
              <tr key={t.id}><td><b>{t.ticket_number}</b></td><td>{t.customer_name}</td>
                <td><span className={`pill ${t.queue_type}`}>{t.queue_type}</span></td>
                <td>{t.issued_at.slice(11, 16)}</td><td>{t.called_at?.slice(11, 16) || '—'}</td>
                <td><span className={`pill ${t.status}`}>{t.status}</span></td></tr>
            ))}</tbody>
          </table>
        </section>
        <section className="card">
          <h2>Event log</h2>
          <table>
            <thead><tr><th>Time</th><th>Ticket</th><th>Action</th><th>Counter</th><th>Note</th></tr></thead>
            <tbody>{rows.map((h) => (
              <tr key={h.id}><td>{h.created_at.slice(11)}</td><td>{h.ticket_number}</td><td>{h.action}</td>
                <td>{h.counter_name || '—'}</td><td className="muted">{h.note || ''}</td></tr>
            ))}</tbody>
          </table>
        </section>
      </div>
    </>
  );
}
