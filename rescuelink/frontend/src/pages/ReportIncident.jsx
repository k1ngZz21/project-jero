import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import IncidentMap from './IncidentMap.jsx';

const CATEGORIES = ['fire', 'medical', 'flood', 'earthquake', 'road_accident', 'rescue', 'other'];
const PRIORITIES = ['critical', 'high', 'medium', 'low'];
export const RESOURCE_TYPES = ['ambulance', 'fire_truck', 'rescue_boat', 'medical_kit', 'stretcher', 'generator', 'rope_kit'];

export default function ReportIncident() {
  const nav = useNavigate();
  const [form, setForm] = useState({ title: '', description: '', category: 'medical', priority: 'high', address: '', people_affected: 0 });
  const [loc, setLoc] = useState(null);
  const [needs, setNeeds] = useState([]);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    if (!loc) return setError('Click the map to set the emergency location.');
    try {
      const doc = await api('/api/incidents', { method: 'POST', body: {
        title: form.title, description: form.description, category: form.category, priority: form.priority,
        people_affected: Number(form.people_affected) || 0,
        location: { ...loc, address: form.address },
        required_resources: needs.filter((n) => n.quantity > 0),
      } });
      nav(`/incidents/${doc.id}`);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <form onSubmit={submit}>
      <h1>Report an emergency</h1>
      {error && <div className="alert error">{error}</div>}
      <div className="split">
        <section className="panel">
          <label>What is happening?<input required minLength={3} value={form.title} onChange={set('title')} /></label>
          <label>Details<textarea required minLength={5} value={form.description} onChange={set('description')} /></label>
          <div className="row">
            <label>Category<select value={form.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Priority<select value={form.priority} onChange={set('priority')}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></label>
            <label>People affected<input type="number" min={0} value={form.people_affected} onChange={set('people_affected')} /></label>
          </div>
          <label>Address / landmark<input required minLength={2} value={form.address} onChange={set('address')} /></label>
          <h2>Resources needed</h2>
          {needs.map((n, i) => (
            <div className="row" key={i}>
              <select value={n.type} onChange={(e) => setNeeds(needs.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))}>
                {RESOURCE_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
              <input type="number" min={1} max={20} value={n.quantity} style={{ width: 80 }}
                onChange={(e) => setNeeds(needs.map((x, j) => (j === i ? { ...x, quantity: Number(e.target.value) } : x)))} />
              <button type="button" className="ghost" onClick={() => setNeeds(needs.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <button type="button" className="ghost" onClick={() => setNeeds([...needs, { type: 'medical_kit', quantity: 1 }])}>+ Add resource</button>
        </section>
        <section className="panel">
          <h2>Location</h2>
          <IncidentMap picked={loc} onPick={setLoc} />
          <p className="muted mono">{loc ? `lat ${loc.lat}, lng ${loc.lng}` : 'Click the map to place the incident.'}</p>
        </section>
      </div>
      <button>Submit report</button>
    </form>
  );
}
