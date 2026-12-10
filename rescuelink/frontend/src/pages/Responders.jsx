import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { isDispatcher } from '../App.jsx';
import { RESOURCE_TYPES } from './ReportIncident.jsx';

const SKILLS = ['first_aid', 'paramedic', 'firefighting', 'water_rescue', 'search_rescue', 'hazmat', 'traffic'];
const blank = { name: '', unit: '', level: 1, lat: 10.315, lng: 123.89, address: '', skills: ['first_aid'], equipment: [] };

export default function Responders() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(blank);
  const [error, setError] = useState('');
  const load = () => api('/api/responders').then(setRows).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const toggle = (k, v) => setForm({ ...form, [k]: form[k].includes(v) ? form[k].filter((x) => x !== v) : [...form[k], v] });
  const create = async (e) => {
    e.preventDefault();
    try {
      await api('/api/responders', { method: 'POST', body: { name: form.name, unit: form.unit, level: Number(form.level),
        skills: form.skills, equipment: form.equipment,
        location: { lat: Number(form.lat), lng: Number(form.lng), address: form.address } } });
      setForm(blank);
      load();
    } catch (err) { setError(err.message); }
  };
  const setStatus = async (id, status) => {
    try { await api(`/api/responders/${id}`, { method: 'PATCH', body: { status } }); load(); } catch (err) { setError(err.message); }
  };

  return (
    <>
      <h1>Responders</h1>
      {error && <div className="alert error">{error}</div>}
      <div className="panel">
        <table>
          <thead><tr><th>Name</th><th>Skills</th><th>Level</th><th>Equipment</th><th>Base</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><b>{r.name}</b><div className="muted">{r.unit}</div></td>
              <td>{r.skills.map((s) => <span key={s} className="chip">{s}</span>)}</td>
              <td className="mono">{r.level}</td>
              <td>{r.equipment.map((s) => <span key={s} className="chip">{s}</span>)}</td>
              <td>{r.location.address}</td>
              <td><span className={`st ${r.status}`}>{r.status.replace('_', ' ')}</span></td>
              <td>{isDispatcher(user) && r.status !== 'assigned' && (
                <button className="ghost" onClick={() => setStatus(r.id, r.status === 'available' ? 'off_duty' : 'available')}>
                  {r.status === 'available' ? 'Set off duty' : 'Set available'}</button>)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {user?.role === 'admin' && (
        <form className="panel" onSubmit={create}>
          <h2>Add responder (admin)</h2>
          <div className="row">
            <label>Name<input required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Unit<input required minLength={2} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></label>
            <label>Level<select value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
              <option value={1}>1 basic</option><option value={2}>2 advanced</option><option value={3}>3 specialist</option></select></label>
            <label>Base address<input required minLength={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
            <label>Lat<input type="number" step="any" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} /></label>
            <label>Lng<input type="number" step="any" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} /></label>
          </div>
          <p className="muted">Skills</p>
          <div className="row">{SKILLS.map((s) => <button type="button" key={s} className={form.skills.includes(s) ? 'go' : 'ghost'} onClick={() => toggle('skills', s)}>{s}</button>)}</div>
          <p className="muted">Equipment carried</p>
          <div className="row">{RESOURCE_TYPES.map((s) => <button type="button" key={s} className={form.equipment.includes(s) ? 'go' : 'ghost'} onClick={() => toggle('equipment', s)}>{s}</button>)}</div>
          <button style={{ marginTop: '1rem' }}>Add responder</button>
        </form>
      )}
    </>
  );
}
