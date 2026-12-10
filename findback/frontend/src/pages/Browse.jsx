import { useEffect, useState } from 'react';
import { api } from '../api.js';
import ItemCard from './ItemCard.jsx';

const STATUSES = {
  lost: ['open', 'recovered', 'closed'],
  found: ['available', 'claim_pending', 'claimed', 'returned'],
};

export default function Browse() {
  const [kind, setKind] = useState('lost');
  const [cats, setCats] = useState([]);
  const [filters, setFilters] = useState({ q: '', category_id: '', status: '', color: '', location: '' });
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => { api('/api/categories').then(setCats).catch(() => {}); }, []);

  useEffect(() => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    api(`/api/${kind}?${params}`).then(setItems).then(() => setError('')).catch((e) => setError(e.message));
  }, [kind, filters]);

  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  return (
    <>
      <h1>Browse reports</h1>
      <div className="tabs">
        <button className={kind === 'lost' ? 'on' : ''} onClick={() => { setKind('lost'); setFilters({ ...filters, status: '' }); }}>Lost items</button>
        <button className={kind === 'found' ? 'on' : ''} onClick={() => { setKind('found'); setFilters({ ...filters, status: '' }); }}>Found items</button>
      </div>
      <div className="panel row">
        <label style={{ flex: 2 }}>Search<input placeholder="title or description" value={filters.q} onChange={set('q')} /></label>
        <label>Category
          <select value={filters.category_id} onChange={set('category_id')}>
            <option value="">All</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>Status
          <select value={filters.status} onChange={set('status')}>
            <option value="">All</option>
            {STATUSES[kind].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </select>
        </label>
        <label>Color<input value={filters.color} onChange={set('color')} /></label>
        <label>Location<input value={filters.location} onChange={set('location')} /></label>
      </div>
      {error && <div className="alert error">{error}</div>}
      <p className="muted">{items.length} result(s)</p>
      <div className="grid">{items.map((i) => <ItemCard key={i.id} item={i} kind={kind} />)}</div>
    </>
  );
}
