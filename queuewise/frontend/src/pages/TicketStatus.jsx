import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api.js';
import { TicketCard } from './Kiosk.jsx';

export default function TicketStatus() {
  const { id } = useParams();
  const [t, setT] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => api(`/api/tickets/${id}`).then(setT).catch((e) => setError(e.message));
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [id]);
  if (error) return <div className="alert error">{error}</div>;
  if (!t) return <p className="muted">Loading…</p>;
  return (
    <div className="card" style={{ maxWidth: 520, margin: '1rem auto', textAlign: 'center' }}>
      <h1>Ticket status</h1>
      <TicketCard t={t} />
      <p className="muted">This page refreshes every 5 seconds.</p>
    </div>
  );
}
