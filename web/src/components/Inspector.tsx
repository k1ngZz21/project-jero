// Transaction inspector: Isolation Lens, Before/After snapshots and Transaction Timeline.
// Every number shown here comes from this dashboard's own API (and so from its own database).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HttpClient, TimelineEntry, TxView } from '../api/http';
import type { TransactionController } from '../hooks/useTransaction';
import { describeError, fmtTime, shortId } from '../lib/format';
import {
  asObject, asRows, cell, compareRows, offset, tableDiff,
  type InspectorConfig, type Row, type SnapshotTable,
} from '../lib/snapshot';
import { Tabs } from './Widgets';

type TabKey = 'lens' | 'diff' | 'timeline';

interface Props {
  tx: TransactionController;
  client: HttpClient;
  config: InspectorConfig;
  /** Changes whenever data was written, so the lens and history refresh. */
  version: number;
}

export function Inspector({ tx, client, config, version }: Props) {
  const [tab, setTab] = useState<TabKey>('lens');
  const lastResult = useRef<string | null>(null);
  const activeId = tx.view?.txId ?? null;

  // Follow the transaction: show the lens while it runs and the before/after view once it ends.
  useEffect(() => { if (activeId) setTab('lens'); }, [activeId]);
  useEffect(() => {
    const id = tx.result?.txId ?? null;
    if (id && id !== lastResult.current) setTab('diff');
    lastResult.current = id;
  }, [tx.result?.txId]);

  return (
    <section className="panel inspector" aria-label="Transaction inspector">
      <div className="panel-head">
        <h2>Transaction inspector</h2>
        <span className="hint">Read from the database by this dashboard&apos;s API</span>
      </div>
      <Tabs tabs={[
        { key: 'lens' as const, label: 'Isolation lens' },
        { key: 'diff' as const, label: 'Before / after' },
        { key: 'timeline' as const, label: 'Timeline' },
      ]} current={tab} onChange={setTab} />
      {tab === 'lens' && <Lens tx={tx} client={client} config={config} version={version} />}
      {tab === 'diff' && <BeforeAfter tx={tx} config={config} />}
      {tab === 'timeline' && <Timeline tx={tx} client={client} version={version} />}
    </section>
  );
}

// ---------------------------------------------------------------- Isolation lens

interface LensData { inside: unknown; committed: unknown; at: string }

function Lens({ tx, client, config, version }: Props) {
  const [data, setData] = useState<LensData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const txId = tx.view?.txId;
  const ops = tx.view?.operationCount ?? 0;

  const load = useCallback(async () => {
    if (!client.getTx()) return;
    setLoading(true);
    try {
      const r = await client.tx.lens<unknown>();
      setData({ inside: r.inside, committed: r.committed, at: new Date().toISOString() });
      setError(null);
    } catch (err) {
      setError(describeError(err).message);
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (!txId) { setData(null); setError(null); return; }
    void load();
  }, [txId, ops, version, load]);

  return (
    <div className="panel-body">
      <div className="iso-box">
        <h3>{config.isolation.title}</h3>
        <ul>{config.isolation.points.map((p) => <li key={p}>{p}</li>)}</ul>
      </div>
      {!tx.active ? (
        <div className="empty">Start a transaction, make a change, and compare what your transaction sees with what every other session sees.</div>
      ) : (
        <>
          <div className="toolbar lens-bar">
            <span className="lens-legend">
              <span><b className="lens-in">value</b> inside your transaction</span>
              <span><s className="lens-out">value</s> committed (what other sessions see)</span>
            </span>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show unchanged rows</label>
              <button type="button" className="btn small" onClick={() => void load()} disabled={loading}>{loading ? 'Reading…' : 'Read again'}</button>
            </span>
          </div>
          {error && <div className="form-error" role="alert">Could not read the lens: {error}</div>}
          {data && <LensBody data={data} config={config} showAll={showAll} />}
        </>
      )}
    </div>
  );
}

function LensBody({ data, config, showAll }: { data: LensData; config: InspectorConfig; showAll: boolean }) {
  const inside = asObject(data.inside) ?? {};
  const committed = asObject(data.committed) ?? {};
  let differing = 0;
  const tables = config.tables.map((t) => {
    const rows = compareRows(asRows(inside[t.key]), asRows(committed[t.key]), t.rowKey);
    const diff = rows.filter((r) => r.state !== 'same');
    differing += diff.length;
    return { t, rows, diff };
  });
  const scalars = (config.scalars ?? []).map((s) => ({ ...s, inside: inside[s.key], committed: committed[s.key] }));
  differing += scalars.filter((s) => JSON.stringify(s.inside) !== JSON.stringify(s.committed)).length;

  return (
    <div className="lens" data-testid="lens">
      <p className={`lens-summary${differing ? ' differs' : ''}`}>
        {differing
          ? <><strong>{differing} difference{differing === 1 ? '' : 's'}</strong> between your transaction and committed data. Other sessions cannot see your pending changes.</>
          : <>No differences yet: your transaction sees the same data as everyone else.</>}
        <span className="hint"> Read at {fmtTime(data.at)}.</span>
      </p>
      {scalars.length > 0 && (
        <div className="lens-scalars">
          {scalars.map((s) => {
            const differs = JSON.stringify(s.inside) !== JSON.stringify(s.committed);
            return (
              <div key={s.key} className={`lens-scalar${differs ? ' differs' : ''}`}>
                <span className="label">{s.label}</span>
                <b className="lens-in">{cell(s.inside)}</b>
                {differs && <s className="lens-out">{cell(s.committed)}</s>}
              </div>
            );
          })}
        </div>
      )}
      {tables.map(({ t, rows, diff }) => {
        const shown = showAll ? rows : diff;
        return (
          <div className="lens-table" key={t.key}>
            <h3>{t.label} <span className="hint">{rows.length} row(s) · {diff.length} differ</span></h3>
            {shown.length === 0 ? null : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>State</th>{t.columns.map((c) => <th key={c.key}>{c.header}</th>)}</tr></thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.key} data-lens={r.state} className={r.state === 'same' ? undefined : r.state === 'gone' ? 'row-pending-deleted' : 'row-pending-changed'}>
                        <td><LensBadge state={r.state} /></td>
                        {t.columns.map((c) => <td key={c.key}><LensCell column={c.key} r={r} /></td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function LensBadge({ state }: { state: string }) {
  if (state === 'new') return <span className="badge pending">ONLY IN YOUR TX</span>;
  if (state === 'gone') return <span className="badge deleted">DELETED IN YOUR TX</span>;
  if (state === 'changed') return <span className="badge pending">CHANGED IN YOUR TX</span>;
  return <span className="badge committed">SAME</span>;
}

function LensCell({ column, r }: { column: string; r: { state: string; inside?: Row; committed?: Row; fields: string[] } }) {
  if (r.state === 'new') return <b className="lens-in">{cell(r.inside?.[column])}</b>;
  if (r.state === 'gone') return <s className="lens-out">{cell(r.committed?.[column])}</s>;
  if (r.fields.includes(column)) {
    return <><b className="lens-in">{cell(r.inside?.[column])}</b> <s className="lens-out">{cell(r.committed?.[column])}</s></>;
  }
  return <>{cell(r.inside?.[column])}</>;
}

// ---------------------------------------------------------------- Before / after

function BeforeAfter({ tx, config }: { tx: TransactionController; config: InspectorConfig }) {
  if (tx.active && tx.view) {
    return (
      <div className="panel-body">
        <div className="empty">
          The <strong>before</strong> snapshot was read from committed data at BEGIN ({fmtTime(tx.view.startedAt)}).
          The <strong>after</strong> snapshot is read when the transaction ends; then both are compared here.
        </div>
      </div>
    );
  }
  const r = tx.result;
  if (!r) return <div className="panel-body"><div className="empty">No finished transaction yet. Start one, change something, then commit or roll back.</div></div>;
  return <DiffView view={r} config={config} />;
}

function DiffView({ view, config }: { view: TxView; config: InspectorConfig }) {
  if (!view.before || !view.after) {
    return <div className="panel-body"><div className="empty">Snapshots are not available for transaction {shortId(view.txId)}.</div></div>;
  }
  const before = asObject(view.before) ?? {};
  const after = asObject(view.after) ?? {};
  const diffs = config.tables.map((t) => ({ t, d: tableDiff(t, view.before, view.after, view.diff) }));
  const scalars = (config.scalars ?? []).map((s) => ({ ...s, before: before[s.key], after: after[s.key] }));
  const changedTables = diffs.filter((x) => x.d && !x.d.unchanged).length;
  const changedScalars = scalars.filter((s) => JSON.stringify(s.before) !== JSON.stringify(s.after)).length;
  const identical = changedTables === 0 && changedScalars === 0;
  const committed = view.status === 'committed';

  return (
    <div className="panel-body" data-testid="before-after">
      <div className={`diff-verdict ${committed ? 'committed' : 'rolled_back'}`}>
        <span className={`badge ${view.status}`}>{view.status.replace('_', ' ').toUpperCase()}</span>{' '}
        {identical
          ? committed
            ? 'Committed, but the committed data did not change.'
            : 'The database is identical to the BEFORE snapshot: every change in this transaction was discarded.'
          : committed
            ? `The committed data changed in ${changedTables + changedScalars} place(s), shown below.`
            : `Data differs from the BEFORE snapshot in ${changedTables + changedScalars} place(s). The transaction rolled back, so these were made by other sessions in the meantime.`}
        <div className="hint">Before: committed data at BEGIN ({fmtTime(view.startedAt)}). After: committed data after {committed ? 'COMMIT' : 'ROLLBACK'}{view.endedAt ? ` (${fmtTime(view.endedAt)})` : ''}.</div>
      </div>

      {scalars.length > 0 && (
        <div className="lens-scalars">
          {scalars.map((s) => {
            const differs = JSON.stringify(s.before) !== JSON.stringify(s.after);
            return (
              <div key={s.key} className={`lens-scalar${differs ? ' differs' : ''}`}>
                <span className="label">{s.label}</span>
                {differs ? <><s className="lens-out">{cell(s.before)}</s> → <b className="lens-in">{cell(s.after)}</b></> : <span>{cell(s.after)} (unchanged)</span>}
              </div>
            );
          })}
        </div>
      )}

      {diffs.map(({ t, d }) => <TableDiffView key={t.key} table={t} diff={d} />)}
    </div>
  );
}

function TableDiffView({ table, diff }: { table: SnapshotTable; diff: ReturnType<typeof tableDiff> }) {
  if (!diff) return null;
  const label = (row: Row) => table.columns.slice(0, 3).map((c) => cell(row[c.key])).join(' · ');
  return (
    <div className="diff-table">
      <h3>{table.label} {diff.unchanged && <span className="hint">no changes</span>}</h3>
      {!diff.unchanged && (
        <ul className="diff-list">
          {diff.added.map((r) => <li key={`a${table.rowKey(r)}`} className="added"><span className="diff-sign">+</span> {label(r)}</li>)}
          {diff.removed.map((r) => <li key={`r${table.rowKey(r)}`} className="removed"><span className="diff-sign">−</span> {label(r)}</li>)}
          {diff.changed.map((c) => (
            <li key={`c${c.key}`} className="changed">
              <span className="diff-sign">~</span> {label(c.after)}
              <span className="diff-fields">
                {Object.keys({ ...c.before, ...c.after })
                  .filter((k) => JSON.stringify(c.before[k]) !== JSON.stringify(c.after[k]))
                  .map((k) => <span key={k}><code>{k}</code>: <s className="lens-out">{cell(c.before[k])}</s> → <b className="lens-in">{cell(c.after[k])}</b></span>)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Timeline

interface BriefTx { txId: string; status: string; startedAt: string; endedAt: string | null; reason: string | null; operationCount: number }

const ENTRY_CLASS: Record<TimelineEntry['type'], string> = {
  BEGIN: 'begin', OPERATION: 'op', COMMIT: 'commit', ROLLBACK: 'rollback', EXPIRED: 'rollback',
};

function Timeline({ tx, client, version }: { tx: TransactionController; client: HttpClient; version: number }) {
  const view = tx.view ?? tx.result;
  const [history, setHistory] = useState<{ active: BriefTx[]; recent: BriefTx[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    client.request<{ active: BriefTx[]; recent: BriefTx[] }>('GET', '/tx', { view: 'committed' })
      .then((r) => { if (!cancelled) { setHistory(r.data); setError(null); } })
      .catch((err) => { if (!cancelled) setError(describeError(err).message); });
    return () => { cancelled = true; };
  }, [client, version, tx.view?.operationCount, tx.result?.txId]);

  return (
    <div className="panel-body">
      {!view?.timeline ? (
        <div className="empty">No transaction yet. Its BEGIN, each operation and the COMMIT or ROLLBACK will appear here.</div>
      ) : (
        <>
          <h3 className="tl-head">Transaction <code>{shortId(view.txId)}</code> <span className={`badge ${view.status === 'active' ? 'pending' : view.status}`}>{view.status.replace('_', ' ').toUpperCase()}</span></h3>
          <ol className="tl" data-testid="timeline">
            {view.timeline.map((e, i) => (
              <li key={i} className={`tl-${ENTRY_CLASS[e.type]}${e.status === 'failed' ? ' tl-failed' : ''}`}>
                <span className="tl-dot" aria-hidden="true" />
                <div className="tl-main">
                  <span className="tl-type">{e.type === 'OPERATION' ? (e.status === 'failed' ? 'FAILED' : 'OPERATION') : e.type}</span>
                  {e.statement && <code>{e.statement}</code>}
                  {e.operation && <span className="tl-op">{e.operation}</span>}
                  <span className="tl-time">{offset(view.startedAt, e.at)} · {fmtTime(e.at)}</span>
                </div>
                {(e.summary || e.error || e.reason) && (
                  <div className="tl-detail">{e.summary ?? e.error ?? e.reason}</div>
                )}
                {e.type === 'OPERATION' && e.status !== 'failed' && (
                  <span className={`badge ${view.status === 'active' ? 'pending' : view.status === 'committed' ? 'committed' : 'rolled_back'}`}>
                    {view.status === 'active' ? 'pending' : view.status === 'committed' ? 'committed' : 'rolled back'}
                  </span>
                )}
              </li>
            ))}
          </ol>
          {view.status !== 'active' && (
            <p className="hint">These entries were written to this database&apos;s <code>audit_log</code> after the transaction ended, so they survive a rollback. See the Audit trail tab.</p>
          )}
        </>
      )}

      <h3 className="tl-head">Transactions on this API</h3>
      {error && <div className="form-error" role="alert">{error}</div>}
      {history && (history.active.length + history.recent.length === 0
        ? <div className="empty">No transactions since the API started.</div>
        : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Transaction</th><th>Status</th><th className="num">Changes</th><th>Started</th><th>Reason</th></tr></thead>
              <tbody>
                {[...history.active, ...history.recent].map((t) => (
                  <tr key={t.txId}>
                    <td className="mono">{shortId(t.txId)}{(t.txId === tx.view?.txId || t.txId === tx.result?.txId) && <span className="badge info" style={{ marginLeft: 6 }}>yours</span>}</td>
                    <td><span className={`badge ${t.status === 'active' ? 'pending' : t.status}`}>{t.status.replace('_', ' ')}</span></td>
                    <td className="num">{t.operationCount}</td>
                    <td className="mono">{fmtTime(t.startedAt)}</td>
                    <td>{t.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}
