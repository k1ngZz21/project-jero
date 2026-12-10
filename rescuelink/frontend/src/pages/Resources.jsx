import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { RESOURCE_TYPES } from './ReportIncident.jsx';

export default function Resources() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ type: 'medical_kit', name: '', station: '', total: 1 });
  const [error, setError] = useState('');
  const load = () => api('/api/resources').then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const admin = user?.role === 'admin';

  const create = async (e) => {
    e.preventDefault();
    try { await api('/api/resources', { method: 'POST', body: { ...form, total: Number(form.total) } }); load(); }
    catch (err) { setError(err.message); }
  };
  const setTotal = async (r) => {
    const v = window.prompt(`New total for ${r.name}`, r.total);
    if (v === null) return;
    try { await api(`/api/resources/${r.id}`, { method: 'PATCH', body: { total: Number(v) } }); load(); } catch (err) { setError(err.message); }
  };
  const remove = async (r) => {
    try { await api(`/api/resources/${r.id}`, { method: 'DELETE' }); load(); } catch (err) { setError(err.message); }
  };

  return (
    <>
      <h1>Resources</h1>
      {error && <div className="alert error">{error}</div>}
      <div className="panel">
        <table>
          <thead><tr><th>Resource</th><th>Type</th><th>Station</th><th>Available</th><th>In use</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><b>{r.name}</b></td><td className="mono">{r.type}</td><td>{r.station}</td>
              <td>
                <span className="mono">{r.available} / {r.total}</span>
                <div className="meter" style={{ width: 120 }}><span style={{ width: `${r.total ? (r.available / r.total) * 100 : 0}%`,
                  background: r.available === 0 ? 'var(--red)' : undefined }} /></div>
              </td>
              <td className="mono">{r.total - r.available}</td>
              <td>{admin && <><button className="ghost" onClick={() => setTotal(r)}>Edit total</button>{' '}
                <button className="ghost" onClick={() => remove(r)}>Delete</button></>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {admin && (
        <form className="panel row" onSubmit={create}>
          <label>Type<select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{RESOURCE_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
          <label>Name<input required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Station<input required minLength={2} value={form.station} onChange={(e) => setForm({ ...form, station: e.target.value })} /></label>
          <label>Total<input type="number" min={0} value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} /></label>
          <button>Add resource</button>
        </form>
      )}
    </>
  );
}
