import { useCallback, useEffect, useState } from 'react';
import { API_URL, api } from '../api.js';

/** Live chain shown on every page: this UI -> its API -> its database. Polls /api/health every 10 s. */
export function StatusBar() {
  const [h, setH] = useState(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    const load = () => fetch(`${API_URL}/api/health`)
      .then((r) => r.json().then((j) => { setH(j); setDown(false); }))
      .catch(() => { setH(null); setDown(true); });
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);
  const ok = h?.status === 'ok';
  const dot = (good) => <span className="sb-dot" style={{ background: good ? '#22c55e' : '#ef4444' }} />;
  return (
    <div className="statusbar">
      <span>{dot(true)}UI <b>{window.location.host}</b></span>
      <span className="sb-arrow">→</span>
      <span>{dot(!down)}API <b>{API_URL.replace('http://', '')}</b> {down ? 'not reachable' : 'online'}</span>
      <span className="sb-arrow">→</span>
      {h && (
        <span>{dot(ok)}{h.database} {h.version || ''} <b>{h.schema || h.db || h.file}</b>
          {ok ? ` · ${h.tables ?? h.collections} ${h.database === 'MongoDB' ? 'collections' : 'tables'}`
            : ` · ${h.error}${h.hint ? ` (${h.hint})` : ''}`}
          {h.replica_set ? ` · replica set ${h.replica_set}` : ''}
        </span>
      )}
      {!h && <span>{dot(false)}database unknown (API not reachable)</span>}
      <a className="sb-docs" href={`${API_URL}/docs`} target="_blank" rel="noreferrer">API docs</a>
    </div>
  );
}

function Cell({ v }) {
  if (v === null || v === undefined) return <span style={{ opacity: 0.45 }}>NULL</span>;
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return <span title={s}>{s.length > 60 ? `${s.slice(0, 60)}…` : s}</span>;
}

/** Read-only view of the live database tables, served by this system's own API. */
export default function DatabaseView() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [at, setAt] = useState(null);
  const load = useCallback(() => api('/api/database').then((x) => { setD(x); setAt(new Date()); setError(''); })
    .catch((e) => setError(e.status === 401 || e.status === 403 ? `${e.message}. Log in with a privileged account.` : e.message)), []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="dbview">
      <div className="db-head">
        <h1 style={{ margin: 0 }}>Live database</h1>
        <button onClick={load}>Refresh</button>
        {at && <span className="muted">read at {at.toLocaleTimeString()}</span>}
      </div>
      {error && <div className="alert error">{error}</div>}
      {d && (
        <>
          <div className="db-meta">
            <div><span className="muted">Engine</span><b>{d.database} {d.version}</b></div>
            <div><span className="muted">{d.database === 'SQLite' ? 'File' : 'Database'}</span><b>{d.schema}</b></div>
            {d.connected_as && <div><span className="muted">Connected as</span><b>{d.connected_as}</b></div>}
            {d.isolation && <div><span className="muted">Isolation</span><b>{d.isolation}</b></div>}
            {d.replica_set && <div><span className="muted">Replica set</span><b>{d.replica_set} ({d.primary})</b></div>}
            {d.journal_mode && <div><span className="muted">Journal / FKs</span><b>{d.journal_mode} / {d.foreign_keys ? 'on' : 'off'}</b></div>}
            {d.size_kb !== undefined && <div><span className="muted">Size</span><b>{d.size_kb} KB</b></div>}
          </div>
          <p className="muted">Read-only. Newest 10 rows per {d.database === 'MongoDB' ? 'collection' : 'table'}. Password hashes are never sent to the browser.</p>
          {d.tables.map((t) => {
            const cols = t.columns || [...new Set(t.rows.flatMap((r) => Object.keys(r)))];
            return (
              <section key={t.name} className="db-table">
                <h3>{t.name} <span className="muted">· {t.rows_total} {d.database === 'MongoDB' ? 'documents' : 'rows'}</span></h3>
                {t.indexes && <p className="muted">Indexes: {t.indexes.join(', ')} · Validator requires: {t.validator_required.join(', ') || 'none'}</p>}
                {t.hidden_columns?.length > 0 && <p className="muted">Hidden: {t.hidden_columns.join(', ')}</p>}
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                    <tbody>{t.rows.map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => <td key={c}><Cell v={r[c]} /></td>)}</tr>)}</tbody>
                  </table>
                </div>
                {!t.rows.length && <p className="muted">Empty.</p>}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
