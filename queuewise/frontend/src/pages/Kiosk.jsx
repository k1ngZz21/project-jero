import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';

const PRIORITY = [
  ['none', 'Regular'], ['senior', 'Senior citizen'], ['pwd', 'Person with disability'],
  ['pregnant', 'Pregnant'], ['emergency', 'Emergency'],
];

export function TicketCard({ t }) {
  return (
    <div className={`ticket ${t.queue_type}`}>
      <div className="muted">{t.category}</div>
      <div className="big">{t.ticket_number}</div>
      <span className={`pill ${t.queue_type}`}>{t.queue_type} queue</span>{' '}
      <span className={`pill ${t.status}`}>{t.status}</span>
      {t.wait && (
        <p style={{ fontSize: '1.15rem' }}>
          Position <b>{t.wait.position}</b> · about <b>{t.wait.estimated_wait_minutes ?? '?'} min</b> wait
          <br /><span className="muted">{t.wait.open_counters} open counter(s), {t.wait.avg_service_minutes} min per customer ({t.wait.basis})</span>
        </p>
      )}
      {t.status === 'serving' && <p style={{ fontSize: '1.3rem' }}>Please go to <b>{t.counter_name}</b></p>}
    </div>
  );
}

export default function Kiosk() {
  const [cats, setCats] = useState([]);
  const [form, setForm] = useState({ category_id: null, name: '', phone: '', priority_type: 'none' });
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/api/categories').then((c) => setCats(c.filter((x) => x.active))).catch((e) => setError(e.message)); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      setTicket(await api('/api/tickets', { method: 'POST', body: { ...form, phone: form.phone || null } }));
      setForm({ ...form, name: '', phone: '', priority_type: 'none' });
    } catch (err) { setError(err.message); }
  };

  if (ticket) return (
    <div className="card" style={{ maxWidth: 520, margin: '1rem auto', textAlign: 'center' }}>
      <h1>Your ticket</h1>
      <TicketCard t={ticket} />
      <p className="muted">Track it any time: <Link to={`/ticket/${ticket.id}`}>/ticket/{ticket.id}</Link></p>
      <button className="huge" onClick={() => setTicket(null)}>Done</button>
    </div>
  );

  return (
    <form onSubmit={submit}>
      <h1>Welcome. Choose a service</h1>
      {error && <div className="alert error">{error}</div>}
      <div className="grid" style={{ marginBottom: '1.5rem' }}>
        {cats.map((c) => (
          <button type="button" key={c.id} className={`service ${form.category_id === c.id ? 'on' : ''}`} onClick={() => setForm({ ...form, category_id: c.id })}>
            <div className="code">{c.code}</div>
            <h3>{c.name}</h3>
            <div className="muted">about {c.avg_service_minutes} min per customer</div>
          </button>
        ))}
      </div>
      <div className="card">
        <div className="row">
          <label style={{ flex: 1 }}>Your name<input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Mobile (optional)<input value={form.phone} pattern="[0-9+\- ]*" onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        </div>
        <p className="muted">Priority lane (staff may ask for an ID)</p>
        <div className="row" style={{ marginBottom: '1rem' }}>
          {PRIORITY.map(([v, l]) => (
            <button type="button" key={v} className={form.priority_type === v ? (v === 'none' ? '' : 'gold') : 'light'}
              onClick={() => setForm({ ...form, priority_type: v })}>{l}</button>
          ))}
        </div>
        <button className="huge mint" disabled={!form.category_id}>Print my ticket</button>
      </div>
    </form>
  );
}
