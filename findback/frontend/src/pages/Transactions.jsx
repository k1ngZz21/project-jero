import { useEffect, useState } from 'react';
import { api } from '../api.js';
import TxLog, { BeforeAfter } from './TxLog.jsx';

export default function Transactions() {
  const [claims, setClaims] = useState([]);
  const [claimId, setClaimId] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api('/api/claims?status=pending').then((c) => {
    setClaims(c);
    setClaimId((cur) => (c.some((x) => String(x.id) === String(cur)) ? cur : c[0]?.id ?? ''));
  });
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const run = async (mode) => {
    setBusy(true);
    setError('');
    try {
      setResult(await api('/api/transactions/demo', { method: 'POST', body: { claim_id: Number(claimId), mode } }));
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const newClaim = async () => {
    const r = await api('/api/transactions/demo-claim', { method: 'POST' });
    await load();
    setClaimId(r.claim_id);
  };

  return (
    <>
      <h1>Transaction demonstration: claim approval (MySQL)</h1>
      <div className="panel">
        <p>Approving a claim runs one InnoDB transaction:</p>
        <ol>
          <li>START TRANSACTION</li>
          <li>Lock the claim and item with <code>SELECT … FOR UPDATE</code>; verify the item is not already claimed</li>
          <li>Update the claim status (and reject competing claims)</li>
          <li>Update the item recovery status (found item → claimed, lost report → recovered)</li>
          <li>Insert an <code>item_recovery_logs</code> row</li>
          <li>COMMIT if every step succeeded, otherwise ROLLBACK</li>
        </ol>
        <p className="muted"><b>ROLLBACK mode</b> makes step 5 insert a log row for a user that does not exist. MySQL rejects it
          with a real foreign-key error (1452), after steps 3 and 4 already ran inside the transaction. The after-values
          below are re-read from MySQL on a separate connection.</p>
        <div className="row">
          <label>Pending claim
            <select value={claimId} onChange={(e) => setClaimId(e.target.value)}>
              {claims.map((c) => <option key={c.id} value={c.id}>#{c.id} {c.item_title} ({c.claimant_name})</option>)}
            </select>
          </label>
          <button className="secondary" onClick={newClaim}>Create a fresh demo claim</button>
        </div>
        <div className="row">
          <button disabled={!claimId || busy} onClick={() => run('commit')}>Run COMMIT</button>
          <button className="danger" disabled={!claimId || busy} onClick={() => run('rollback')}>Run ROLLBACK (forced failure)</button>
        </div>
      </div>
      {error && <div className="alert error">{error}</div>}
      {result && (
        <div className="split">
          <section className="panel">
            <h2>Execution log <span className={`badge ${result.status}`}>{result.status.replace('_', ' ')}</span></h2>
            <TxLog steps={result.log} />
          </section>
          <section className="panel">
            <h2>Database verification</h2>
            <BeforeAfter before={result.before} after={result.after} />
            <div className={`alert ${result.verified ? 'ok' : 'error'}`} style={{ marginTop: '1rem' }}>
              {result.status === 'committed'
                ? `COMMIT verified: ${Object.keys(result.changed_fields).length} value(s) changed in MySQL.`
                : result.verified
                  ? 'ROLLBACK verified: no value changed. The partial updates from steps 3 and 4 were not saved.'
                  : 'Verification failed: values changed after a rollback.'}
            </div>
            <p className="muted">{result.verification_note}</p>
          </section>
        </div>
      )}
    </>
  );
}
