// UI 3 — MongoDB Field Reports. Talks ONLY to the MongoDB API (mongoApi / mongoClient).
import { useCallback, useEffect, useRef, useState } from 'react';
import { DISPATCH_STATUSES, INCIDENT_STATUSES, INCIDENT_TYPES, mongoApi, mongoClient, type Dispatch, type Incident } from '../api/mongo';
import { useDashboardKit } from '../hooks/useDashboardKit';
import { useDualData } from '../hooks/useDualData';
import { useHealth } from '../hooks/useHealth';
import { useAudit } from '../hooks/useAudit';
import { markRows, pendingCount } from '../lib/rowState';
import { fmtDateTime, fmtNum } from '../lib/format';
import { StatusPill } from '../components/StatusPill';
import { TxBar, type TxStatements } from '../components/TxBar';
import { TxPanel } from '../components/TxPanel';
import { ActivityLog } from '../components/ActivityLog';
import { Inspector } from '../components/Inspector';
import { FailureInjection } from '../components/FailureInjection';
import type { InspectorConfig } from '../lib/snapshot';
import { DataTable, type Column } from '../components/DataTable';
import { ConfirmDialog, FormDialog, type FieldDef } from '../components/FormDialog';
import { AuditTable, Legend, StatTiles, Tabs, Toolbar } from '../components/Widgets';

const STATEMENTS: TxStatements = { begin: 'session.startTransaction()', commit: 'session.commitTransaction()', rollback: 'session.abortTransaction()' };
const INSPECTOR: InspectorConfig = {
  tables: [
    { key: 'incidents', label: 'Incidents', rowKey: (r) => String(r.id),
      columns: [{ key: 'title', header: 'Title' }, { key: 'type', header: 'Type' }, { key: 'status', header: 'Status' }, { key: 'timelineEntries', header: 'Timeline entries' }] },
    { key: 'dispatches', label: 'Dispatches', rowKey: (r) => String(r.id),
      columns: [{ key: 'vehicle', header: 'Vehicle' }, { key: 'packs', header: 'Packs' }, { key: 'status', header: 'Status' }, { key: 'incidentId', header: 'Incident' }] },
  ],
  isolation: {
    title: 'MongoDB · replica set rs0 · readConcern "snapshot", writeConcern "majority"',
    points: [
      'Your view is read with the transaction\'s ClientSession; the committed view is read without a session.',
      'Writes inside the session are invisible to everyone else until commitTransaction.',
      'If another session writes the same document, one of the two gets a WriteConflict (TransientTransactionError).',
    ],
  },
  injection: {
    title: 'Invalid dispatch: break the $jsonSchema validator',
    explanation: 'Marks an incident dispatched, then inserts a dispatch with packs = -5. The collection validator rejects the insert (code 121) and the API calls abortTransaction, so the incident update is undone too.',
    statement: 'db.dispatches.insertOne({ packs: -5, … })  → Document failed validation',
  },
};
type TabKey = 'incidents' | 'dispatches' | 'audit';

type DialogState =
  | { kind: 'incident'; row?: Incident }
  | { kind: 'dispatch'; incident: Incident }
  | { kind: 'doc'; title: string; doc: unknown }
  | { kind: 'confirm'; title: string; message: string; confirmLabel: string; run: () => Promise<unknown> }
  | null;

async function loadAll(view: 'tx' | 'committed') {
  const [overview, incidents, dispatches] = await Promise.all([mongoApi.overview(view), mongoApi.incidents(view), mongoApi.dispatches(view)]);
  return { overview: overview.data, incidents: incidents.data, dispatches: dispatches.data };
}

const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

/** "key = value" lines -> object. Numbers and true/false keep their type (flexible document fields). */
export function parseDetails(text: string): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  text.split('\n').map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
    const eq = line.indexOf('=');
    if (eq < 1) throw new Error(`Details line ${i + 1}: use the form key = value`);
    const key = line.slice(0, eq).trim();
    const raw = line.slice(eq + 1).trim();
    out[key] = raw === 'true' ? true : raw === 'false' ? false : raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
  });
  return out;
}

/** "item = quantity" lines -> needs array. */
export function parseNeeds(text: string): { item: string; quantity: number }[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line, i) => {
    const eq = line.lastIndexOf('=');
    const quantity = Number(line.slice(eq + 1).trim());
    if (eq < 1 || !Number.isInteger(quantity)) throw new Error(`Needs line ${i + 1}: use the form item = quantity`);
    return { item: line.slice(0, eq).trim(), quantity };
  });
}

const detailsToText = (d?: Record<string, unknown>) => Object.entries(d ?? {}).map(([k, v]) => `${k} = ${v}`).join('\n');
const needsToText = (n?: { item: string; quantity: number }[]) => (n ?? []).map((x) => `${x.item} = ${x.quantity}`).join('\n');

function Severity({ level }: { level: number }) {
  return (
    <span className="sev" aria-label={`Severity ${level} of 5`} title={`Severity ${level}/5`}>
      {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= level ? 'on' : undefined} />)}
    </span>
  );
}

function DocDialog({ title, doc, onClose }: { title: string; doc: unknown; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-labelledby="doc-title" style={{ width: 'min(680px, calc(100vw - 32px))' }}>
      <div className="dialog-head"><h2 id="doc-title">{title}</h2><button type="button" className="btn ghost small" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="dialog-body">
        <div className="dialog-note">The document as stored in MongoDB (BSON shown as JSON). Note the type-specific <code>details</code> object and nested arrays.</div>
        <pre className="mono" style={{ margin: 0, maxHeight: 420, overflow: 'auto', background: 'var(--surface-2)', padding: 12, borderRadius: 6, border: '1px solid var(--line)' }}>
          {JSON.stringify(doc, null, 2)}
        </pre>
      </div>
      <div className="dialog-foot"><button type="button" className="btn" onClick={onClose}>Close</button></div>
    </dialog>
  );
}

export default function MongoDashboard() {
  const kit = useDashboardKit(mongoClient, STATEMENTS);
  const { tx } = kit;
  const health = useHealth(mongoApi.health);
  const loader = useCallback((view: 'tx' | 'committed') => loadAll(view), [kit.version]); // reload after every change
  const data = useDualData(loader, tx.active);
  const audit = useAudit(mongoApi.audit, kit.version);
  const [tab, setTab] = useState<TabKey>('incidents');
  const [dialog, setDialog] = useState<DialogState>(null);

  const inside = data.inside;
  const committed = data.committed;
  const incidents = markRows(inside?.incidents, committed?.incidents, (r) => r._id);
  const dispatches = markRows(inside?.dispatches, committed?.dispatches, (r) => r._id);
  const showState = tx.active;
  const ov = inside?.overview;
  const cov = committed?.overview;
  const titleOf = (id: string) => inside?.incidents.find((i) => i._id === id)?.title ?? id.slice(0, 8);

  function renderDialog() {
    if (!dialog) return null;
    const close = () => setDialog(null);
    if (dialog.kind === 'doc') return <DocDialog title={dialog.title} doc={dialog.doc} onClose={close} />;
    if (dialog.kind === 'confirm') {
      return <ConfirmDialog title={dialog.title} message={dialog.message} confirmLabel={dialog.confirmLabel} txActive={tx.active}
        onConfirm={async () => { await dialog.run(); }} onClose={close} />;
    }
    if (dialog.kind === 'dispatch') {
      const inc = dialog.incident;
      const fields: FieldDef[] = [
        { name: 'packs', label: 'Relief packs', type: 'number', min: 1, max: 5000, required: true },
        { name: 'vehicle', label: 'Vehicle', required: true, placeholder: 'Truck 3' },
        { name: 'team', label: 'Team', required: true, placeholder: 'Team Bravo' },
        { name: 'notes', label: 'Notes', placeholder: 'optional' },
      ];
      return <FormDialog title={`Approve & dispatch: ${inc.title}`} fields={fields} submitLabel="Approve & dispatch" txActive={tx.active} onClose={close}
        initial={{ packs: String(inc.affectedFamilies || 1) }}
        onSubmit={async (v) => {
          await kit.runWrite('Approve & dispatch', () => mongoApi.dispatch(inc._id, {
            packs: num(v.packs), vehicle: v.vehicle.trim(), team: v.team.trim(), ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
          }), (d) => `${d.packs} packs via ${d.vehicle} → "${inc.title}" (incident + dispatch documents)`);
        }} />;
    }
    const row = dialog.row;
    const fields: FieldDef[] = [
      ...(row ? [] : [{ name: 'type', label: 'Disaster type', type: 'select' as const, options: INCIDENT_TYPES.map((t) => ({ value: t, label: t })) }]),
      { name: 'title', label: 'Title', required: true },
      { name: 'barangay', label: 'Barangay', required: true },
      { name: 'municipality', label: 'Municipality / city', required: true },
      { name: 'severity', label: 'Severity (1–5)', type: 'number', min: 1, max: 5, required: true },
      ...(row ? [{ name: 'status', label: 'Status', type: 'select' as const, options: INCIDENT_STATUSES.map((s) => ({ value: s, label: s })) }] : []),
      { name: 'affectedFamilies', label: 'Affected families', type: 'number', min: 0 },
      { name: 'details', label: 'Disaster-specific details', type: 'textarea',
        placeholder: 'waterLevelCm = 120\nroadsPassable = false',
        help: 'One "key = value" per line. Each disaster type can store different fields, e.g. flood: waterLevelCm; fire: housesBurned; earthquake: magnitude.' },
      { name: 'needs', label: 'Needs', type: 'textarea', placeholder: 'Family food pack = 80', help: 'One "item = quantity" per line (stored as a nested array).' },
    ];
    const initial: Record<string, string> = row ? {
      title: row.title, barangay: row.location.barangay, municipality: row.location.municipality, severity: String(row.severity),
      status: row.status, affectedFamilies: String(row.affectedFamilies ?? 0), details: detailsToText(row.details), needs: needsToText(row.needs),
    } : { severity: '3', affectedFamilies: '0' };
    return <FormDialog title={row ? 'Edit incident report' : 'New incident report'} fields={fields} initial={initial} txActive={tx.active} onClose={close}
      submitLabel={row ? 'Save changes' : 'File report'}
      onSubmit={async (v) => {
        const common = {
          title: v.title.trim(),
          location: { barangay: v.barangay.trim(), municipality: v.municipality.trim() },
          severity: num(v.severity),
          affectedFamilies: v.affectedFamilies.trim() === '' ? 0 : num(v.affectedFamilies),
          details: parseDetails(v.details),
          needs: parseNeeds(v.needs),
        };
        if (row) await kit.runWrite('Update incident', () => mongoApi.updateIncident(row._id, { ...common, status: v.status }), (d) => `"${d.title}" updated`);
        else await kit.runWrite('Report incident', () => mongoApi.createIncident({ type: v.type, ...common }), (d) => `${d.type}: "${d.title}"`);
      }} />;
  }

  const incCols: Column<Incident>[] = [
    { key: 'type', header: 'Type', render: (r) => <span className="badge neutral">{r.type}</span> },
    { key: 'title', header: 'Report', render: (r) => <><strong>{r.title}</strong><br /><small style={{ color: 'var(--ink-3)' }}>{r.location.barangay}, {r.location.municipality}</small></> },
    { key: 'sev', header: 'Severity', render: (r) => <Severity level={r.severity} /> },
    { key: 'status', header: 'Status', render: (r) => <span className={`badge ${r.status === 'dispatched' ? 'info' : r.status === 'closed' ? 'neutral' : 'pending'}`}>{r.status}</span> },
    { key: 'fam', header: 'Families', numeric: true, render: (r) => fmtNum(r.affectedFamilies) },
    { key: 'disp', header: 'Dispatches', numeric: true, render: (r) => r.dispatchCount },
    { key: 'tl', header: 'Timeline', numeric: true, render: (r) => r.timeline.length },
  ];
  const dispCols: Column<Dispatch>[] = [
    { key: 'inc', header: 'Incident', render: (r) => titleOf(r.incidentId) },
    { key: 'packs', header: 'Packs', numeric: true, render: (r) => fmtNum(r.packs) },
    { key: 'veh', header: 'Vehicle', render: (r) => r.vehicle },
    { key: 'team', header: 'Team', render: (r) => r.team },
    { key: 'status', header: 'Status', render: (r) => <span className={`badge ${r.status === 'delivered' ? 'committed' : r.status === 'cancelled' ? 'neutral' : 'info'}`}>{r.status.replace('_', ' ')}</span> },
    { key: 'at', header: 'Dispatched', render: (r) => <span className="mono">{fmtDateTime(r.dispatchedAt)}</span> },
  ];

  const tabs = [
    { key: 'incidents' as const, label: 'Incident reports', count: incidents.length },
    { key: 'dispatches' as const, label: 'Dispatches', count: dispatches.length },
    { key: 'audit' as const, label: 'Audit trail' },
  ];

  return (
    <div className="db-mongo">
      <header className="page-head">
        <div>
          <div className="eyebrow">MongoDB 7 · Documents · Field Reports</div>
          <h1>Incident reports &amp; relief dispatches</h1>
          <p>Each report is a document whose shape depends on the disaster. Approving a dispatch updates the incident and inserts a
            dispatch document in one multi-document transaction (replica set <code>rs0</code>).</p>
        </div>
        <StatusPill health={health} describe={(h) => `MongoDB ${h.version} · ${h.replicaSet} ${h.member}`} />
      </header>

      <TxBar tx={tx} statements={STATEMENTS} disabled={health.state === 'down'} onBegin={kit.begin} onCommit={kit.commit} onRollback={kit.rollback} />

      <div className="layout">
        <div className="stack">
          {data.error && <div className="form-error" role="alert">Could not load data from the MongoDB API: {data.error}</div>}
          <StatTiles tiles={[
            { label: 'Incident reports', value: ov?.counts.incidents ?? '—', committedValue: cov?.counts.incidents },
            { label: 'Families affected', value: ov?.counts.affectedFamilies ?? '—', committedValue: cov?.counts.affectedFamilies },
            { label: 'Dispatches', value: ov?.counts.dispatches ?? '—', committedValue: cov?.counts.dispatches },
            { label: 'Packs dispatched', value: ov?.counts.packsDispatched ?? '—', committedValue: cov?.counts.packsDispatched },
            { label: 'Awaiting dispatch', value: (ov?.byStatus ?? []).filter((s) => s.status === 'reported' || s.status === 'approved').reduce((a, s) => a + s.count, 0) },
          ]} />

          <section className="panel">
            <Tabs tabs={tabs} current={tab} onChange={setTab} />
            {showState && tab !== 'audit' && <div className="toolbar"><Legend /><span className="hint">{pendingCount(incidents) + pendingCount(dispatches)} pending document(s)</span></div>}

            {tab === 'incidents' && <>
              <Toolbar hint="Only reported or approved incidents can be dispatched.">
                <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'incident' })}>New incident report</button>
              </Toolbar>
              <DataTable rows={incidents} columns={incCols} rowKey={(r) => r._id} showState={showState}
                empty={data.loading ? 'Loading…' : 'No incident reports.'}
                actions={(r) => <>
                  {(r.status === 'reported' || r.status === 'approved') &&
                    <button type="button" className="btn small primary" onClick={() => setDialog({ kind: 'dispatch', incident: r })}>Dispatch</button>}
                  <button type="button" className="btn small" onClick={() => { const { dispatchCount: _a, packsDispatched: _b, _state: _c, ...doc } = r; void _a; void _b; void _c; setDialog({ kind: 'doc', title: r.title, doc }); }}>Document</button>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'incident', row: r })}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Delete incident', confirmLabel: 'Delete',
                    message: `Delete "${r.title}"? Incidents with dispatches cannot be deleted.`,
                    run: () => kit.runWrite('Delete incident', () => mongoApi.deleteIncident(r._id), (d) => `"${d.title}" deleted`) })}>Delete</button>
                </>} />
            </>}

            {tab === 'dispatches' && <>
              <Toolbar hint="Dispatch documents reference their incident by ObjectId." />
              <DataTable rows={dispatches} columns={dispCols} rowKey={(r) => r._id} showState={showState} empty="No dispatches yet."
                actions={(r) => <>
                  {DISPATCH_STATUSES.filter((s) => s !== r.status && s !== 'en_route').map((s) => (
                    <button key={s} type="button" className="btn small" onClick={() => kit.runWrite('Update dispatch', () => mongoApi.updateDispatch(r._id, { status: s }), (d) => `${d.vehicle} → ${d.status.replace('_', ' ')}`).catch(() => {})}>
                      {s === 'delivered' ? 'Mark delivered' : 'Mark cancelled'}
                    </button>
                  ))}
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Delete dispatch', confirmLabel: 'Delete',
                    message: `Delete the dispatch of ${r.packs} packs via ${r.vehicle}?`,
                    run: () => kit.runWrite('Delete dispatch', () => mongoApi.deleteDispatch(r._id), (d) => `dispatch via ${d.vehicle} deleted`) })}>Delete</button>
                </>} />
            </>}

            {tab === 'audit' && <>
              <Toolbar hint="Stored in MongoDB collection audit_log, written outside the transaction session." />
              <AuditTable rows={audit.rows} error={audit.error} />
            </>}
          </section>

          <Inspector tx={tx} client={mongoClient} config={INSPECTOR} version={kit.version} />
        </div>

        <aside className="stack side">
          <TxPanel tx={tx} />
          <FailureInjection tx={tx} injection={INSPECTOR.injection} onInject={kit.inject} />
          <ActivityLog entries={kit.log.entries} />
        </aside>
      </div>
      {renderDialog()}
    </div>
  );
}
