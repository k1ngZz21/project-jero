import { useEffect, useState } from 'react';
import { api } from '../api.js';
import TxLog, { BeforeAfter } from './TxLog.jsx';

function flatten(snap) {
  const { resources_available: res, ...rest } = snap;
  return { ...rest, ...Object.fromEntries(Object.entries(res).map(([k, v]) => [`available: ${k}`, v])) };
}

export default function Transactions() {
  const [incidents, setIncidents] = useState([]);
  const [responders, setResponders] = useState([]);
  const [pick, setPick] = useState({ incident_id: '', responder_id: '' });
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => Promise.all([api('/api/incidents?status=open'), api('/api/responders?status=available')]).then(([i, r]) => {
    setIncidents(i);
    setResponders(r);
    setPick((p) => ({
      incident_id: i.some((x) => x.id === p.incident_id) ? p.incident_id : i[0]?.id || '',
      responder_id: r.some((x) => x.id === p.responder_id) ? p.responder_id : r[0]?.id || '',
    }));
  });
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const run = async (mode) => {
    setBusy(true);
    setError('');
    try {
      setResult(await api('/api/transactions/demo', { method: 'POST', body: { mode, ...pick } }));
      await load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <>
      <h1>Transaction demo: responder assignment (MongoDB)</h1>
      <div className="panel">
        <p>Assigning a responder is one multi-document transaction on replica set <span className="mono">rs0</span>:</p>
        <ol>
          <li>Start a client session</li>
          <li>Start a transaction (read concern snapshot, write concern majority)</li>
          <li>Check the responder is available and not already on this incident</li>
          <li>Check resource availability (1 medical kit)</li>
          <li>Insert the <span className="mono">assignments</span> document</li>
          <li>Update the responder status to assigned</li>
          <li>Reserve the resources (<span className="mono">$inc available</span>)</li>
          <li>Update the incident and write an <span className="mono">incident_logs</span> entry</li>
          <li>COMMIT, or ABORT if any step fails</li>
        </ol>
        <p className="muted"><b>ABORT mode</b> makes step 7 push the stock below zero. The collection&apos;s
          <span className="mono"> $jsonSchema</span> validator (<span className="mono">available ≥ 0</span>) rejects the write with
          MongoDB error 121 after steps 5 and 6 already ran inside the transaction. After-values are re-read with a new client.</p>
        <div className="row">
          <label>Incident<select value={pick.incident_id} onChange={(e) => setPick({ ...pick, incident_id: e.target.value })}>
            {incidents.map((i) => <option key={i.id} value={i.id}>[{i.priority}] {i.title}</option>)}</select></label>
          <label>Available responder<select value={pick.responder_id} onChange={(e) => setPick({ ...pick, responder_id: e.target.value })}>
            {responders.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <button className="go" disabled={busy || !pick.responder_id || !pick.incident_id} onClick={() => run('commit')}>Run COMMIT</button>
          <button disabled={busy || !pick.responder_id || !pick.incident_id} onClick={() => run('abort')}>Run ABORT (forced failure)</button>
        </div>
        {!responders.length && <p className="muted">No responder is available. Complete an assignment on the Assignments page first.</p>}
      </div>
      {error && <div className="alert error">{error}</div>}
      {result && (
        <div className="split">
          <section className="panel">
            <h2>Execution log <span className={`st ${result.status}`}>{result.status}</span></h2>
            <p className="muted">{result.responder.name} → {result.incident.title}</p>
            <TxLog steps={result.log} />
          </section>
          <section className="panel">
            <h2>Database verification</h2>
            <BeforeAfter before={flatten(result.before)} after={flatten(result.after)} />
            <div className={`alert ${result.verified ? 'ok' : 'error'}`} style={{ marginTop: '1rem' }}>
              {result.status === 'committed'
                ? `COMMIT verified: ${Object.keys(result.changed_fields).length} value(s) changed in MongoDB.`
                : result.verified
                  ? 'ABORT verified: nothing changed. The assignment insert and responder update were discarded.'
                  : 'Verification failed: values changed after an abort.'}
            </div>
            <p className="muted">{result.verification_note}</p>
          </section>
        </div>
      )}
    </>
  );
}
