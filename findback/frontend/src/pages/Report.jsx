import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';

const today = () => new Date().toISOString().slice(0, 10);

export default function Report() {
  const nav = useNavigate();
  const [kind, setKind] = useState('lost');
  const [cats, setCats] = useState([]);
  const [form, setForm] = useState({ category_id: '', title: '', description: '', color: '', location: '', date: today(),
    hidden_details: '', storage_location: '' });
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api('/api/categories').then(setCats); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (photo && photo.size > 5 * 1024 * 1024) return setError('Photo must be 5 MB or smaller.');
    setBusy(true);
    try {
      const body = { category_id: Number(form.category_id), title: form.title, description: form.description,
        color: form.color || null, location: form.location };
      if (kind === 'lost') body.date_lost = form.date;
      else Object.assign(body, { date_found: form.date, hidden_details: form.hidden_details || null,
        storage_location: form.storage_location || null });
      const item = await api(`/api/${kind}`, { method: 'POST', body });
      if (photo) {
        const fd = new FormData();
        fd.append('file', photo);
        await api(`/api/${kind}/${item.id}/photo`, { method: 'POST', form: fd });
      }
      nav(`/items/${kind}/${item.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="panel" onSubmit={submit} style={{ maxWidth: 720 }}>
      <h1>Report an item</h1>
      <div className="tabs">
        <button type="button" className={kind === 'lost' ? 'on' : ''} onClick={() => setKind('lost')}>I lost something</button>
        <button type="button" className={kind === 'found' ? 'on' : ''} onClick={() => setKind('found')}>I found something</button>
      </div>
      {error && <div className="alert error">{error}</div>}
      <div className="split">
        <label>Category
          <select required value={form.category_id} onChange={set('category_id')}>
            <option value="">Choose…</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>Title<input required minLength={3} maxLength={120} value={form.title} onChange={set('title')} /></label>
        <label>Color<input maxLength={40} value={form.color} onChange={set('color')} /></label>
        <label>{kind === 'lost' ? 'Where was it lost?' : 'Where was it found?'}
          <input required minLength={2} value={form.location} onChange={set('location')} /></label>
        <label>{kind === 'lost' ? 'Date lost' : 'Date found'}
          <input type="date" required max={today()} value={form.date} onChange={set('date')} /></label>
        <label>Photo (JPEG, PNG, GIF or WEBP, max 5 MB)
          <input type="file" accept="image/jpeg,image/png,image/gif,image/webp" onChange={(e) => setPhoto(e.target.files[0] || null)} /></label>
      </div>
      <label>Description<textarea required minLength={5} value={form.description} onChange={set('description')} /></label>
      {kind === 'found' && (
        <div className="split">
          <label>Private identifying detail (never shown publicly)
            <input placeholder="e.g. engraving, wallpaper, contents" value={form.hidden_details} onChange={set('hidden_details')} /></label>
          <label>Where is it stored now?<input value={form.storage_location} onChange={set('storage_location')} /></label>
        </div>
      )}
      <button disabled={busy}>{busy ? 'Saving…' : 'Submit report'}</button>
    </form>
  );
}
