import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Display() {
  const [board, setBoard] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => api('/api/queue').then((b) => { setBoard(b); setError(''); }).catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);
  if (error) return <div className="alert error">{error}</div>;
  if (!board) return <p className="muted">Loading…</p>;
  return (
    <div className="board">
      <h2>Now serving</h2>
      <div className="counters">
        {board.counters.map((c) => (
          <div key={c.id} className={`counter ${c.status}`}>
            <div>{c.name}</div>
            <div className="num">{c.status === 'closed' ? 'CLOSED' : c.now_serving || '—'}</div>
            <div style={{ opacity: .7, fontSize: '.85rem' }}>{c.category || 'All services'}</div>
          </div>
        ))}
      </div>
      <h2>Next in line (expected order)</h2>
      <div className="next">
        {board.waiting.slice(0, 15).map((t) => (
          <span key={t.id} className={t.queue_type} title={`${t.category}, waiting ${t.minutes_waiting} min`}>{t.ticket_number}</span>
        ))}
        {!board.waiting.length && <span>No one waiting</span>}
      </div>
      <div className="split" style={{ marginTop: '1.5rem' }}>
        <div>
          <h2>Waiting per service</h2>
          {board.categories.map((c) => <div key={c.id} style={{ padding: '.25rem 0' }}>{c.code} · {c.name}: <b>{c.waiting}</b></div>)}
        </div>
        <div>
          <h2>How the order is decided</h2>
          {board.rules.map((r) => <div key={r} style={{ fontSize: '.9rem', padding: '.2rem 0', opacity: .9 }}>{r}</div>)}
          <div style={{ fontSize: '.85rem', opacity: .7, marginTop: '.4rem' }}>Gold border = priority lane.</div>
        </div>
      </div>
    </div>
  );
}
