import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import ItemCard from './ItemCard.jsx';

export default function Home() {
  const [stats, setStats] = useState(null);
  const [lost, setLost] = useState([]);
  const [found, setFound] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api('/api/stats'), api('/api/lost?status=open'), api('/api/found?status=available')])
      .then(([s, l, f]) => { setStats(s); setLost(l.slice(0, 4)); setFound(f.slice(0, 4)); })
      .catch((e) => setError(e.message));
  }, []);

  return (
    <>
      <section className="hero">
        <h1>Lost something? Found something?</h1>
        <p>FindBack connects lost-item reports with found items, suggests likely matches, and releases items only after the owner is verified.</p>
        <div className="row">
          <Link className="button amber" to="/report">Report an item</Link>
          <Link className="button secondary" style={{ color: '#fff', borderColor: '#fff' }} to="/browse">Browse reports</Link>
        </div>
      </section>
      {error && <div className="alert error">{error}</div>}
      {stats && (
        <div className="stats">
          <div className="stat"><b>{stats.lost_open}</b>open lost reports</div>
          <div className="stat"><b>{stats.found_available}</b>found items waiting</div>
          <div className="stat"><b>{stats.claims_pending}</b>claims under review</div>
          <div className="stat"><b>{stats.lost_recovered}</b>items recovered</div>
          <div className="stat"><b>{stats.found_claimed}</b>items released</div>
        </div>
      )}
      <h2>Recently lost</h2>
      <div className="grid" style={{ marginBottom: '1.5rem' }}>
        {lost.map((i) => <ItemCard key={i.id} item={i} kind="lost" />)}
        {!lost.length && <p className="muted">No open lost reports.</p>}
      </div>
      <h2>Recently found</h2>
      <div className="grid">
        {found.map((i) => <ItemCard key={i.id} item={i} kind="found" />)}
        {!found.length && <p className="muted">No found items waiting.</p>}
      </div>
    </>
  );
}
