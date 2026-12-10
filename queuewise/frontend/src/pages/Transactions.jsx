import { useEffect, useState } from 'react';
import { api } from '../api.js';
import TxLog, { BeforeAfter } from './TxLog.jsx';

export default function Transactions() {
  const [counters, setCounters] = useState([]);
  const [cats, setCats] = useState([]);
  const [counterId, setCounterId] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api('/api/counters'), api('/api/categories')]).then(([c, k]) => { setCounters(c); setCats(k); }).catch((e) => setError(e.message));
  }, []);

  const run = async (mode) => {
    setBusy(true);
    setError('');
    try { setResult(await api('/api/transactions/demo', { method: 'POST', body: { mode, counter_id: Number(counterId) } })); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const issue = async () => {
    const c = counters.find((x) => x.id === Number(counterId));
    const category_id = c?.category_id || cats[0]?.id;
    try {
      const t = await api('/api/tickets', { method: 'POST', body: { name: 'Demo customer', category_id } });
      setError('');
      setResult(null);
      window.alert(`Issued ${t.ticket_number}`);
    } catch (e) { setError(e.message); }
  };

  return (
    <>
      <h1>Transaction demo: serve the next customer (SQLite)</h1>
      <section className="card">
        <ol>
          <li>BEGIN TRANSACTION (<code>BEGIN IMMEDIATE</code> takes the write lock)</li>
          <li>Select the next eligible ticket using the priority rules</li>
          <li>Update the ticket status to serving</li>
          <li>Update the counter assignment (and finish its previous ticket)</li>
          <li>Insert a <code>queue_history</code> record (and update <code>service_statistics</code>)</li>
          <li>COMMIT if successful, ROLLBACK if any operation fails</li>
        </ol>
        <p className="muted"><b>ROLLBACK mode</b> inserts a history row with action <code>&apos;teleported&apos;</code>. The table&apos;s
          CHECK constraint rejects it after steps 3 and 4 already ran. After-values are re-read with a new SQLite connection.</p>
        <div className="row">
          <label>Counter<select value={counterId} onChange={(e) => setCounterId(e.target.value)}>
            {counters.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.category || 'all services'} ({c.status})</option>)}</select></label>
          <button className="light" onClick={issue}>Issue a demo ticket</button>
          <button className="mint" disabled={busy} onClick={() => run('commit')}>Run COMMIT</button>
          <button className="red" disabled={busy} onClick={() => run('rollback')}>Run ROLLBACK (forced failure)</button>
        </div>
      </section>
      {error && <div className="alert error">{error}</div>}
      {result && (
        <div className="split">
          <section className="card">
            <h2>Execution log <span className={`st ${result.status}`}>{result.status.replace('_', ' ')}</span></h2>
            {result.reason && <div className="alert info">{result.reason}</div>}
            <TxLog steps={result.log} />
          </section>
          <section className="card">
            <h2>Database verification</h2>
            <BeforeAfter before={result.before} after={result.after} />
            <div className={`alert ${result.verified ? 'ok' : 'error'}`} style={{ marginTop: '1rem' }}>
              {result.status === 'committed'
                ? `COMMIT verified: ${Object.keys(result.changed_fields).length} value(s) changed in the SQLite file.`
                : result.verified
                  ? 'ROLLBACK verified: nothing changed. The ticket and counter updates were undone.'
                  : 'Verification failed: values changed after a rollback.'}
            </div>
            <p className="muted">{result.verification_note}</p>
          </section>
        </div>
      )}
    </>
  );
}
