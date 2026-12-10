import { useEffect, useState } from 'react';
import { api } from '../api.js';

function CategoryRow({ c, onSaved }) {
  const [f, setF] = useState(c);
  const [msg, setMsg] = useState('');
  const save = async () => {
    try {
      await api(`/api/categories/${c.id}`, { method: 'PATCH', body: {
        name: f.name, avg_service_minutes: Number(f.avg_service_minutes), priority_enabled: !!f.priority_enabled,
        priority_ratio: Number(f.priority_ratio), max_wait_minutes: Number(f.max_wait_minutes), active: !!f.active } });
      setMsg('Saved');
      onSaved();
    } catch (e) { setMsg(e.message); }
  };
  const num = (k) => <input type="number" style={{ width: 80 }} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  return (
    <tr>
      <td><b>{c.code}</b></td>
      <td><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></td>
      <td>{num('avg_service_minutes')}</td>
      <td><input type="checkbox" checked={!!f.priority_enabled} onChange={(e) => setF({ ...f, priority_enabled: e.target.checked })} /></td>
      <td>{num('priority_ratio')}</td>
      <td>{num('max_wait_minutes')}</td>
      <td><input type="checkbox" checked={!!f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /></td>
      <td><button onClick={save}>Save</button> <span className="muted">{msg}</span></td>
    </tr>
  );
}

export default function Settings() {
  const [cats, setCats] = useState([]);
  const [counters, setCounters] = useState([]);
  const [newCat, setNewCat] = useState({ code: '', name: '', avg_service_minutes: 5, priority_ratio: 2, max_wait_minutes: 30 });
  const [newCounter, setNewCounter] = useState({ name: '', category_id: '' });
  const [error, setError] = useState('');
  const load = () => Promise.all([api('/api/categories'), api('/api/counters')]).then(([a, b]) => { setCats(a); setCounters(b); });
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const addCat = async (e) => {
    e.preventDefault();
    try {
      await api('/api/categories', { method: 'POST', body: { ...newCat, code: newCat.code.toUpperCase(),
        avg_service_minutes: Number(newCat.avg_service_minutes), priority_ratio: Number(newCat.priority_ratio),
        max_wait_minutes: Number(newCat.max_wait_minutes) } });
      load();
    } catch (err) { setError(err.message); }
  };
  const addCounter = async (e) => {
    e.preventDefault();
    try {
      await api('/api/counters', { method: 'POST', body: { name: newCounter.name, category_id: newCounter.category_id ? Number(newCounter.category_id) : null } });
      load();
    } catch (err) { setError(err.message); }
  };
  const setCounterCat = async (id, v) => {
    try { await api(`/api/counters/${id}`, { method: 'PATCH', body: { category_id: Number(v) } }); load(); } catch (err) { setError(err.message); }
  };
  const removeCounter = async (id) => {
    try { await api(`/api/counters/${id}`, { method: 'DELETE' }); load(); } catch (err) { setError(err.message); }
  };

  return (
    <>
      <h1>Settings: services and priority rules</h1>
      {error && <div className="alert error">{error}</div>}
      <section className="card">
        <p className="muted"><b>Priority ratio</b>: how many priority tickets a counter may serve in a row before a standard one.
          <b> Max wait</b>: a standard ticket waiting this long is served next, so standard customers never wait indefinitely.
          <b> Avg service</b>: used for wait estimates until 5 tickets in 7 days give a real average.</p>
        <table>
          <thead><tr><th>Code</th><th>Name</th><th>Avg service (min)</th><th>Priority on</th><th>Priority ratio</th><th>Max wait (min)</th><th>Active</th><th /></tr></thead>
          <tbody>{cats.map((c) => <CategoryRow key={c.id} c={c} onSaved={load} />)}</tbody>
        </table>
        <form className="row" onSubmit={addCat} style={{ marginTop: '1rem' }}>
          <label>Code<input required maxLength={1} pattern="[A-Za-z]" style={{ width: 60 }} value={newCat.code} onChange={(e) => setNewCat({ ...newCat, code: e.target.value })} /></label>
          <label>Name<input required minLength={2} value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} /></label>
          <label>Avg min<input type="number" style={{ width: 80 }} value={newCat.avg_service_minutes} onChange={(e) => setNewCat({ ...newCat, avg_service_minutes: e.target.value })} /></label>
          <label>Ratio<input type="number" style={{ width: 70 }} value={newCat.priority_ratio} onChange={(e) => setNewCat({ ...newCat, priority_ratio: e.target.value })} /></label>
          <label>Max wait<input type="number" style={{ width: 80 }} value={newCat.max_wait_minutes} onChange={(e) => setNewCat({ ...newCat, max_wait_minutes: e.target.value })} /></label>
          <button>Add service</button>
        </form>
      </section>
      <section className="card">
        <h2>Service counters</h2>
        <table>
          <thead><tr><th>Counter</th><th>Serves</th><th>Staff</th><th>Status</th><th /></tr></thead>
          <tbody>{counters.map((c) => (
            <tr key={c.id}><td><b>{c.name}</b></td>
              <td><select value={c.category_id || 0} onChange={(e) => setCounterCat(c.id, e.target.value)}>
                <option value={0}>All services</option>{cats.map((k) => <option key={k.id} value={k.id}>{k.code} {k.name}</option>)}</select></td>
              <td>{c.staff_name || '—'}</td><td><span className={`pill ${c.status}`}>{c.status}</span></td>
              <td><button className="light" onClick={() => removeCounter(c.id)}>Delete</button></td></tr>
          ))}</tbody>
        </table>
        <form className="row" onSubmit={addCounter} style={{ marginTop: '1rem' }}>
          <label>Name<input required minLength={2} value={newCounter.name} onChange={(e) => setNewCounter({ ...newCounter, name: e.target.value })} /></label>
          <label>Serves<select value={newCounter.category_id} onChange={(e) => setNewCounter({ ...newCounter, category_id: e.target.value })}>
            <option value="">All services</option>{cats.map((k) => <option key={k.id} value={k.id}>{k.code} {k.name}</option>)}</select></label>
          <button>Add counter</button>
        </form>
      </section>
    </>
  );
}
