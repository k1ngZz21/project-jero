import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { API_URL, api } from '../api.js';
import { useAuth } from '../auth.jsx';

function Matches({ id }) {
  const [data, setData] = useState(null);
  useEffect(() => { api(`/api/lost/${id}/matches`).then(setData); }, [id]);
  if (!data) return null;
  return (
    <section className="panel">
      <h2>Smart matching</h2>
      <div className="alert info">{data.notice}</div>
      {!data.matches.length && <p className="muted">No found item scores 30 or more yet.</p>}
      {data.matches.map((m) => (
        <div key={m.found_item.id} className="tag" style={{ marginBottom: '.8rem' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <Link to={`/items/found/${m.found_item.id}`}><h3>{m.found_item.title}</h3></Link>
              <div className="meta">{m.found_item.location} · {m.found_item.date_found}</div>
            </div>
            <div className="score">{m.score}<span className="muted"> / 100 est.</span></div>
          </div>
          <table style={{ marginTop: '.5rem' }}>
            <tbody>
              {Object.entries(m.breakdown).map(([k, v]) => (
                <tr key={k}>
                  <td style={{ width: 110 }}>{k}</td>
                  <td><div className="bar"><span style={{ width: `${(v / data.weights[k]) * 100}%` }} /></div></td>
                  <td style={{ width: 80 }}>{v} / {data.weights[k]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

function ClaimForm({ item, onDone }) {
  const { user } = useAuth();
  const [mine, setMine] = useState([]);
  const [form, setForm] = useState({ lost_item_id: '', verification_details: '' });
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (user) api('/api/history').then((h) => setMine(h.lost.filter((l) => l.status === 'open'))); }, [user]);
  if (!user) return <p><Link to="/login">Log in</Link> to claim this item.</p>;
  if (!['available', 'claim_pending'].includes(item.status)) return <p className="muted">This item can no longer be claimed.</p>;
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/claims', { method: 'POST', body: { found_item_id: item.id,
        lost_item_id: form.lost_item_id ? Number(form.lost_item_id) : null, verification_details: form.verification_details } });
      setMsg({ ok: true, text: 'Claim submitted. An admin will compare your answers with the private details before release.' });
      onDone();
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    }
  };
  return (
    <form onSubmit={submit}>
      <h3>Is this yours? Submit a claim</h3>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`}>{msg.text}</div>}
      <label>Link to your lost report (optional)
        <select value={form.lost_item_id} onChange={(e) => setForm({ ...form, lost_item_id: e.target.value })}>
          <option value="">None</option>
          {mine.map((l) => <option key={l.id} value={l.id}>#{l.id} {l.title}</option>)}
        </select>
      </label>
      <label>Proof of ownership: describe details only the owner would know
        <textarea required minLength={10} value={form.verification_details}
          onChange={(e) => setForm({ ...form, verification_details: e.target.value })} /></label>
      <button className="amber">Submit claim</button>
    </form>
  );
}

export default function ItemDetail() {
  const { kind, id } = useParams();
  const { user } = useAuth();
  const [item, setItem] = useState(null);
  const [priv, setPriv] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api(`/api/${kind}/${id}`).then(setItem).catch((e) => setError(e.message));
    if (user && kind === 'found') api(`/api/found/${id}/private`).then(setPriv).catch(() => setPriv(null));
  }, [kind, id, user]);
  useEffect(load, [load]);

  if (error) return <div className="alert error">{error}</div>;
  if (!item) return <p className="muted">Loading…</p>;
  return (
    <>
      <div className="split">
        <section className="panel">
          {item.photo_path && <img src={API_URL + item.photo_path} alt={item.title} style={{ width: '100%', borderRadius: 8 }} />}
          <span className={`badge ${item.status}`}>{item.status.replace('_', ' ')}</span>
          <h1>{item.title}</h1>
          <p>{item.description}</p>
          <table><tbody>
            <tr><th>Type</th><td>{kind === 'lost' ? 'Lost report' : 'Found report'}</td></tr>
            <tr><th>Category</th><td>{item.category}</td></tr>
            <tr><th>Color</th><td>{item.color || '—'}</td></tr>
            <tr><th>Location</th><td>{item.location}</td></tr>
            <tr><th>Date</th><td>{item.date_lost || item.date_found}</td></tr>
            {priv && <tr><th>Private detail</th><td>{priv.hidden_details || '—'} <span className="muted">(visible to you as finder/admin)</span></td></tr>}
            {priv && <tr><th>Stored at</th><td>{priv.storage_location || '—'}</td></tr>}
          </tbody></table>
        </section>
        <section className="panel">
          {kind === 'found' ? <ClaimForm item={item} onDone={load} /> : (
            <p className="muted">Possible matches for this lost report are listed below. Open a found item to claim it.</p>
          )}
        </section>
      </div>
      {kind === 'lost' && <Matches id={id} />}
    </>
  );
}
