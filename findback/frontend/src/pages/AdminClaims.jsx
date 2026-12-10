import { useEffect, useState } from 'react';
import { api } from '../api.js';
import TxLog from './TxLog.jsx';

function ClaimRow({ c, reload }) {
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const [result, setResult] = useState(null);
  const act = async (action) => {
    try {
      const r = await api(`/api/claims/${c.id}/${action}`, { method: 'POST', body: { note: note || null, verification_confirmed: confirmed } });
      setResult(r);
    } catch (e) {
      setResult(e.data?.detail?.log ? e.data.detail : { status: 'error', error: e.message });
    }
    reload();
  };
  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>Claim #{c.id}: {c.item_title}</h3>
        <span className={`badge ${c.status}`}>{c.status}</span>
      </div>
      <div className="split">
        <div>
          <p className="muted">Claimant (admin view only)</p>
          <p>{c.claimant_name} · {c.claimant_email}</p>
          <p className="muted">What the claimant says</p>
          <p>{c.verification_details}</p>
        </div>
        <div>
          <p className="muted">Private detail recorded by the finder</p>
          <p><b>{c.hidden_details || 'none recorded'}</b></p>
          <p className="muted">Item status: <span className={`badge ${c.item_status}`}>{c.item_status.replace('_', ' ')}</span></p>
        </div>
      </div>
      {c.status === 'pending' && (
        <>
          <label style={{ flexDirection: 'row', alignItems: 'center' }}>
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            I checked the claimant&apos;s answers against the private detail and their ID.
          </label>
          <label>Note<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="row">
            <button disabled={!confirmed} onClick={() => act('approve')}>Approve and release</button>
            <button className="danger" onClick={() => act('reject')}>Reject</button>
          </div>
        </>
      )}
      {result && <div style={{ marginTop: '1rem' }}>
        {result.error && <div className="alert error">{result.error}</div>}
        {result.log && <TxLog steps={result.log} />}
      </div>}
    </div>
  );
}

export default function AdminClaims() {
  const [filter, setFilter] = useState('pending');
  const [claims, setClaims] = useState([]);
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState('');
  const load = () => {
    api(`/api/claims${filter ? `?status=${filter}` : ''}`).then(setClaims).catch((e) => setError(e.message));
    api('/api/recovery-logs').then(setLogs).catch(() => {});
  };
  useEffect(load, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const markReturned = async (id) => {
    try { await api(`/api/found/${id}`, { method: 'PATCH', body: { status: 'returned' } }); load(); } catch (e) { setError(e.message); }
  };

  return (
    <>
      <h1>Claims review</h1>
      <div className="tabs">
        {['pending', 'approved', 'rejected', ''].map((s) => (
          <button key={s || 'all'} className={filter === s ? 'on' : ''} onClick={() => setFilter(s)}>{s || 'all'}</button>
        ))}
      </div>
      {error && <div className="alert error">{error}</div>}
      {claims.map((c) => (
        <div key={c.id}>
          <ClaimRow c={c} reload={load} />
          {c.status === 'approved' && c.item_status === 'claimed' && (
            <button className="amber" style={{ marginTop: '-.6rem', marginBottom: '1rem' }} onClick={() => markReturned(c.found_item_id)}>
              Mark item #{c.found_item_id} as handed over
            </button>
          )}
        </div>
      ))}
      {!claims.length && <p className="muted">No claims.</p>}
      <section className="panel">
        <h2>Item recovery log</h2>
        <table>
          <thead><tr><th>When</th><th>Item</th><th>Claim</th><th>Action</th><th>By</th><th>Notes</th></tr></thead>
          <tbody>{logs.map((l) => (
            <tr key={l.id}><td>{l.created_at?.replace('T', ' ')}</td><td>#{l.found_item_id} {l.item_title}</td>
              <td>{l.claim_id ? `#${l.claim_id}` : '—'}</td><td>{l.action}</td><td>{l.performed_by}</td><td>{l.notes || ''}</td></tr>
          ))}</tbody>
        </table>
      </section>
    </>
  );
}
