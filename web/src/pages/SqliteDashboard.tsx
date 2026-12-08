// UI 2 — SQLite Evacuation Center Kiosk. Talks ONLY to the SQLite API (sqliteApi / sqliteClient).
import { useCallback, useState } from 'react';
import { sqliteApi, sqliteClient, type Distribution, type Family, type Pack } from '../api/sqlite';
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

const STATEMENTS: TxStatements = { begin: 'BEGIN IMMEDIATE', commit: 'COMMIT', rollback: 'ROLLBACK' };
const INSPECTOR: InspectorConfig = {
  tables: [
    { key: 'packStock', label: 'Pack stock', rowKey: (r) => String(r.packType),
      columns: [{ key: 'packType', header: 'Pack type' }, { key: 'quantity', header: 'Quantity' }] },
    { key: 'distributionsToday', label: 'Distributions today', rowKey: (r) => String(r.id),
      columns: [{ key: 'id', header: '#' }, { key: 'familyCode', header: 'Family' }, { key: 'packType', header: 'Pack type' }, { key: 'quantity', header: 'Quantity' }] },
    { key: 'families', label: 'Families', rowKey: (r) => String(r.id),
      columns: [{ key: 'familyCode', header: 'Code' }, { key: 'headName', header: 'Head of family' }, { key: 'members', header: 'Members' }, { key: 'barangay', header: 'Barangay' }] },
  ],
  isolation: {
    title: 'SQLite · WAL journal · BEGIN IMMEDIATE (serializable)',
    points: [
      'Your view is read on the transaction\'s own database handle; the committed view on a second handle to the same file.',
      'In WAL mode, readers see the last committed snapshot of the file; your uncommitted pages stay in your handle only.',
      'BEGIN IMMEDIATE takes the single write lock: any other writer gets SQLITE_BUSY (HTTP 409) until you commit or roll back.',
    ],
  },
  injection: {
    title: 'Duplicate pack: break the UNIQUE constraint',
    explanation: 'Issues a pack type a family already received today. Stock is reduced first, then the INSERT fails, and the API sends ROLLBACK: the stock change and every earlier change are undone.',
    statement: 'INSERT INTO distributions …  → UNIQUE(family_id, pack_type, day) failed',
  },
};
const PACK_TYPES = ['food', 'water', 'hygiene', 'medical'];
type TabKey = 'families' | 'packs' | 'distributions' | 'audit';

type DialogState =
  | { kind: 'issue'; family?: Family }
  | { kind: 'family'; row?: Family }
  | { kind: 'pack'; row?: Pack }
  | { kind: 'confirm'; title: string; message: string; confirmLabel: string; run: () => Promise<unknown> }
  | null;

async function loadAll(view: 'tx' | 'committed') {
  const [overview, families, packs, distributions] = await Promise.all([
    sqliteApi.overview(view), sqliteApi.families(view), sqliteApi.packs(view), sqliteApi.distributions(view),
  ]);
  return { overview: overview.data, families: families.data, packs: packs.data, distributions: distributions.data };
}

const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

export default function SqliteDashboard() {
  const kit = useDashboardKit(sqliteClient, STATEMENTS);
  const { tx } = kit;
  const health = useHealth(sqliteApi.health);
  const loader = useCallback((view: 'tx' | 'committed') => loadAll(view), [kit.version]); // reload after every change
  const data = useDualData(loader, tx.active);
  const audit = useAudit(sqliteApi.audit, kit.version);
  const [tab, setTab] = useState<TabKey>('families');
  const [dialog, setDialog] = useState<DialogState>(null);

  const inside = data.inside;
  const committed = data.committed;
  const families = markRows(inside?.families, committed?.families, (r) => String(r.id));
  const packs = markRows(inside?.packs, committed?.packs, (r) => r.packType);
  const distributions = markRows(inside?.distributions, committed?.distributions, (r) => String(r.id));
  const showState = tx.active;
  const ov = inside?.overview;
  const cov = committed?.overview;

  const familyOptions = (inside?.families ?? []).map((f) => ({ value: String(f.id), label: `${f.familyCode} — ${f.headName} (${f.members})` }));
  const packOptions = (inside?.packs ?? []).map((p) => ({ value: p.packType, label: `${p.label} — ${p.quantity} left` }));

  function renderDialog() {
    if (!dialog) return null;
    const close = () => setDialog(null);
    if (dialog.kind === 'confirm') {
      return <ConfirmDialog title={dialog.title} message={dialog.message} confirmLabel={dialog.confirmLabel} txActive={tx.active}
        onConfirm={async () => { await dialog.run(); }} onClose={close} />;
    }
    if (dialog.kind === 'issue') {
      const fields: FieldDef[] = [
        { name: 'familyId', label: 'Family', type: 'select', options: familyOptions },
        { name: 'packType', label: 'Pack type', type: 'select', options: packOptions },
        { name: 'quantity', label: 'Quantity', type: 'number', min: 1, max: 20, required: true,
          help: 'A family can receive each pack type once per day: SQLite enforces UNIQUE(family_id, pack_type, day).' },
      ];
      return <FormDialog title="Issue relief pack" fields={fields} submitLabel="Issue pack" txActive={tx.active} onClose={close}
        initial={{ quantity: '1', ...(dialog.family ? { familyId: String(dialog.family.id) } : {}) }}
        onSubmit={async (v) => {
          await kit.runWrite('Issue relief pack', () => sqliteApi.issue({ familyId: num(v.familyId), packType: v.packType, quantity: num(v.quantity) }),
            (d) => `${d.quantity} × ${d.packType} pack to ${d.familyCode}`);
        }} />;
    }
    if (dialog.kind === 'family') {
      const row = dialog.row;
      const fields: FieldDef[] = [
        { name: 'familyCode', label: 'Family code', required: true, placeholder: 'FAM-0006', help: 'Format FAM-0001 (unique).' },
        { name: 'headName', label: 'Head of family', required: true },
        { name: 'members', label: 'Members', type: 'number', min: 1, max: 30, required: true },
        { name: 'barangay', label: 'Barangay', required: true, placeholder: 'Brgy. San Jose' },
      ];
      return <FormDialog title={row ? `Edit ${row.familyCode}` : 'Register family'} fields={fields} txActive={tx.active} onClose={close}
        submitLabel={row ? 'Save changes' : 'Register family'}
        initial={row ? { familyCode: row.familyCode, headName: row.headName, members: String(row.members), barangay: row.barangay } : {}}
        onSubmit={async (v) => {
          const body = { familyCode: v.familyCode.trim(), headName: v.headName.trim(), members: num(v.members), barangay: v.barangay.trim() };
          if (row) await kit.runWrite('Update family', () => sqliteApi.updateFamily(row.id, body), (f) => `${f.familyCode} — ${f.headName}`);
          else await kit.runWrite('Register family', () => sqliteApi.createFamily(body), (f) => `${f.familyCode} — ${f.headName}`);
        }} />;
    }
    const row = dialog.row;
    const missing = PACK_TYPES.filter((t) => !(inside?.packs ?? []).some((p) => p.packType === t));
    const fields: FieldDef[] = [
      ...(row ? [] : [{ name: 'packType', label: 'Pack type', type: 'select' as const, options: missing.map((t) => ({ value: t, label: t })) }]),
      { name: 'label', label: 'Label', required: true },
      { name: 'quantity', label: 'Quantity on hand', type: 'number', min: 0, required: true },
    ];
    return <FormDialog title={row ? `Edit ${row.packType} stock` : 'Add pack type'} fields={fields} txActive={tx.active} onClose={close}
      submitLabel={row ? 'Save stock' : 'Add pack type'}
      initial={row ? { label: row.label, quantity: String(row.quantity) } : {}}
      onSubmit={async (v) => {
        if (row) await kit.runWrite('Update pack stock', () => sqliteApi.updatePack(row.packType, { label: v.label.trim(), quantity: num(v.quantity) }),
          (p) => `${p.packType} = ${p.quantity}`);
        else await kit.runWrite('Add pack type', () => sqliteApi.createPack({ packType: v.packType, label: v.label.trim(), quantity: num(v.quantity) }),
          (p) => `${p.packType} = ${p.quantity}`);
      }} />;
  }

  const famCols: Column<Family>[] = [
    { key: 'code', header: 'Family', render: (r) => <strong>{r.familyCode}</strong> },
    { key: 'head', header: 'Head of family', render: (r) => r.headName },
    { key: 'members', header: 'Members', numeric: true, render: (r) => r.members },
    { key: 'brgy', header: 'Barangay', render: (r) => r.barangay },
    { key: 'today', header: 'Packs today', numeric: true, render: (r) => r.packsToday },
  ];
  const packCols: Column<Pack>[] = [
    { key: 'type', header: 'Type', render: (r) => <span className="badge neutral">{r.packType}</span> },
    { key: 'label', header: 'Label', render: (r) => r.label },
    { key: 'qty', header: 'On hand', numeric: true, render: (r) => <strong style={{ color: r.quantity < 10 ? 'var(--danger)' : undefined }}>{fmtNum(r.quantity)}</strong> },
  ];
  const distCols: Column<Distribution>[] = [
    { key: 'id', header: '#', render: (r) => <code>{r.id}</code> },
    { key: 'fam', header: 'Family', render: (r) => <><strong>{r.familyCode}</strong> {r.headName}</> },
    { key: 'pack', header: 'Pack', render: (r) => <span className="badge neutral">{r.packType}</span> },
    { key: 'qty', header: 'Qty', numeric: true, render: (r) => r.quantity },
    { key: 'day', header: 'Day', render: (r) => <span className="mono">{r.day}</span> },
    { key: 'at', header: 'Issued', render: (r) => <span className="mono">{fmtDateTime(r.issuedAt)}</span> },
  ];

  const tabs = [
    { key: 'families' as const, label: 'Families', count: families.length },
    { key: 'packs' as const, label: 'Pack stock', count: packs.length },
    { key: 'distributions' as const, label: 'Distributions', count: distributions.length },
    { key: 'audit' as const, label: 'Audit trail' },
  ];

  return (
    <div className="db-sqlite">
      <header className="page-head">
        <div>
          <div className="eyebrow">SQLite · Embedded file · Evacuation Center Kiosk</div>
          <h1>Families &amp; relief pack distribution</h1>
          <p>Runs from one local file, no server needed. Issuing a pack lowers the stock and records the distribution in one transaction.
            SQLite allows one writer at a time: while your transaction is open, other writes wait for you.</p>
        </div>
        <StatusPill health={health} describe={(h) => `SQLite ${h.version} · ${h.journalMode.toUpperCase()}`} />
      </header>

      <TxBar tx={tx} statements={STATEMENTS} disabled={health.state === 'down'} onBegin={kit.begin} onCommit={kit.commit} onRollback={kit.rollback} />

      <div className="layout">
        <div className="stack">
          {data.error && <div className="form-error" role="alert">Could not load data from the SQLite API: {data.error}</div>}
          <StatTiles tiles={[
            { label: 'Families registered', value: ov?.counts.families ?? '—', committedValue: cov?.counts.families },
            { label: 'People sheltered', value: ov?.counts.people ?? '—', committedValue: cov?.counts.people },
            { label: 'Packs in stock', value: ov?.counts.packsInStock ?? '—', committedValue: cov?.counts.packsInStock },
            { label: 'Distributions today', value: ov?.counts.distributionsToday ?? '—', committedValue: cov?.counts.distributionsToday, note: ov ? `day ${ov.day} (UTC)` : undefined },
            { label: 'Families served today', value: ov?.counts.familiesServedToday ?? '—', committedValue: cov?.counts.familiesServedToday },
          ]} />

          <section className="panel">
            <Tabs tabs={tabs} current={tab} onChange={setTab} />
            {showState && tab !== 'audit' && <div className="toolbar"><Legend /><span className="hint">{pendingCount(families) + pendingCount(packs) + pendingCount(distributions)} pending row(s)</span></div>}

            {tab === 'families' && <>
              <Toolbar hint="Registered evacuee families. A family that received packs cannot be deleted.">
                <button type="button" className="btn" onClick={() => setDialog({ kind: 'family' })}>Register family</button>
                <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'issue' })}>Issue relief pack</button>
              </Toolbar>
              <DataTable rows={families} columns={famCols} rowKey={(r) => String(r.id)} showState={showState}
                empty={data.loading ? 'Loading…' : 'No families registered.'}
                actions={(r) => <>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'issue', family: r })}>Issue pack</button>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'family', row: r })}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Delete family', confirmLabel: 'Delete',
                    message: `Delete ${r.familyCode} — ${r.headName}?`,
                    run: () => kit.runWrite('Delete family', () => sqliteApi.deleteFamily(r.id), (f) => `${f.familyCode} deleted`) })}>Delete</button>
                </>} />
            </>}

            {tab === 'packs' && <>
              <Toolbar hint="Relief packs held at this evacuation center. Stock can never go below zero (CHECK).">
                {PACK_TYPES.some((t) => !(inside?.packs ?? []).some((p) => p.packType === t)) &&
                  <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'pack' })}>Add pack type</button>}
              </Toolbar>
              <DataTable rows={packs} columns={packCols} rowKey={(r) => r.packType} showState={showState} empty="No pack stock."
                actions={(r) => <>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'pack', row: r })}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Delete pack type', confirmLabel: 'Delete',
                    message: `Remove pack type "${r.packType}"?`,
                    run: () => kit.runWrite('Delete pack type', () => sqliteApi.deletePack(r.packType), (p) => `${p.packType} removed`) })}>Delete</button>
                </>} />
            </>}

            {tab === 'distributions' && <>
              <Toolbar hint="Most recent distributions. Cancelling returns the packs to stock in the same transaction.">
                <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'issue' })}>Issue relief pack</button>
              </Toolbar>
              <DataTable rows={distributions} columns={distCols} rowKey={(r) => String(r.id)} showState={showState} empty="No distributions yet."
                actions={(r) => (
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Cancel distribution', confirmLabel: 'Cancel distribution',
                    message: `Cancel the ${r.packType} pack issued to ${r.familyCode} and return it to stock?`,
                    run: () => kit.runWrite('Cancel distribution', () => sqliteApi.cancelDistribution(r.id), (d) => `${d.packType} pack for ${d.familyCode} returned to stock`) })}>Cancel</button>
                )} />
            </>}

            {tab === 'audit' && <>
              <Toolbar hint="Stored in SQLite table audit_log, inside the same database file." />
              <AuditTable rows={audit.rows} error={audit.error} />
            </>}
          </section>

          <Inspector tx={tx} client={sqliteClient} config={INSPECTOR} version={kit.version} />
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
