// UI 1 — MySQL Central Command. Talks ONLY to the MySQL API (mysqlApi / mysqlClient).
import { useCallback, useState } from 'react';
import { mysqlApi, mysqlClient, type InventoryRow, type Item, type Transfer, type Warehouse } from '../api/mysql';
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
import { ConfirmDialog, FormDialog, type FieldDef, type FormValues } from '../components/FormDialog';
import { AuditTable, Legend, StatTiles, Tabs, Toolbar } from '../components/Widgets';

const STATEMENTS: TxStatements = { begin: 'START TRANSACTION', commit: 'COMMIT', rollback: 'ROLLBACK' };
const INSPECTOR: InspectorConfig = {
  tables: [
    { key: 'inventory', label: 'Inventory', rowKey: (r) => `${r.warehouseId}:${r.itemId}`,
      columns: [{ key: 'warehouseCode', header: 'Warehouse' }, { key: 'sku', header: 'SKU' }, { key: 'quantity', header: 'Quantity' }] },
    { key: 'latestTransfers', label: 'Latest transfers', rowKey: (r) => String(r.id),
      columns: [{ key: 'id', header: '#' }, { key: 'fromCode', header: 'From' }, { key: 'toCode', header: 'To' }, { key: 'sku', header: 'SKU' }, { key: 'quantity', header: 'Quantity' }] },
    { key: 'warehouses', label: 'Warehouses', rowKey: (r) => String(r.id),
      columns: [{ key: 'code', header: 'Code' }, { key: 'name', header: 'Name' }, { key: 'region', header: 'Region' }] },
    { key: 'items', label: 'Relief items', rowKey: (r) => String(r.id),
      columns: [{ key: 'sku', header: 'SKU' }, { key: 'name', header: 'Name' }, { key: 'category', header: 'Category' }, { key: 'unit', header: 'Unit' }] },
  ],
  scalars: [{ key: 'transferCount', label: 'Transfers recorded' }],
  isolation: {
    title: 'InnoDB · REPEATABLE READ (server default, checked on this server)',
    points: [
      'Your view is read on the transaction\'s own connection; the committed view is read on a different pooled connection.',
      'MVCC: other sessions keep reading the last committed row versions and never see your uncommitted changes.',
      'Rows you changed stay locked; another writer waits up to 5 s (innodb_lock_wait_timeout) and then gets an error.',
    ],
  },
  injection: {
    title: 'Over-transfer: break the CHECK constraint',
    explanation: 'Transfers one unit more than the smallest stock row holds. MySQL rejects the UPDATE, and the API sends ROLLBACK, which undoes every earlier change in the transaction too.',
    statement: 'UPDATE inventory SET quantity = quantity - n …  → violates chk_inventory_quantity_non_negative',
  },
};
const CATEGORIES = ['food', 'water', 'hygiene', 'medical', 'shelter'];
type TabKey = 'inventory' | 'transfers' | 'warehouses' | 'items' | 'audit';

type DialogState =
  | { kind: 'transfer'; from?: InventoryRow }
  | { kind: 'stock'; row?: InventoryRow }
  | { kind: 'warehouse'; row?: Warehouse }
  | { kind: 'item'; row?: Item }
  | { kind: 'confirm'; title: string; message: string; run: () => Promise<unknown> }
  | null;

async function loadAll(view: 'tx' | 'committed') {
  const [overview, inventory, warehouses, items, transfers] = await Promise.all([
    mysqlApi.overview(view), mysqlApi.inventory(view), mysqlApi.warehouses(view), mysqlApi.items(view), mysqlApi.transfers(view),
  ]);
  return { overview: overview.data, inventory: inventory.data, warehouses: warehouses.data, items: items.data, transfers: transfers.data };
}

const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

export default function MysqlDashboard() {
  const kit = useDashboardKit(mysqlClient, STATEMENTS);
  const { tx } = kit;
  const health = useHealth(mysqlApi.health);
  const loader = useCallback((view: 'tx' | 'committed') => loadAll(view), [kit.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useDualData(loader, tx.active);
  const audit = useAudit(mysqlApi.audit, kit.version);
  const [tab, setTab] = useState<TabKey>('inventory');
  const [dialog, setDialog] = useState<DialogState>(null);

  const inside = data.inside;
  const committed = data.committed;
  const inventory = markRows(inside?.inventory, committed?.inventory, (r) => `${r.warehouseId}:${r.itemId}`);
  const warehouses = markRows(inside?.warehouses, committed?.warehouses, (r) => String(r.id));
  const items = markRows(inside?.items, committed?.items, (r) => String(r.id));
  const transfers = markRows(inside?.transfers, committed?.transfers, (r) => String(r.id));
  const showState = tx.active;

  const whOptions = (inside?.warehouses ?? []).map((w) => ({ value: String(w.id), label: `${w.code} — ${w.name}` }));
  const itemOptions = (inside?.items ?? []).map((i) => ({ value: String(i.id), label: `${i.sku} — ${i.name}` }));

  const ov = inside?.overview;
  const cov = committed?.overview;

  // ---------- dialogs ----------
  function renderDialog() {
    if (!dialog) return null;
    const close = () => setDialog(null);
    if (dialog.kind === 'confirm') {
      return <ConfirmDialog title={dialog.title} message={dialog.message} confirmLabel="Delete" txActive={tx.active}
        onConfirm={async () => { await dialog.run(); }} onClose={close} />;
    }
    if (dialog.kind === 'transfer') {
      const fields: FieldDef[] = [
        { name: 'fromWarehouseId', label: 'From warehouse', type: 'select', options: whOptions, required: true },
        { name: 'toWarehouseId', label: 'To warehouse', type: 'select', options: whOptions, required: true },
        { name: 'itemId', label: 'Relief item', type: 'select', options: itemOptions, required: true },
        { name: 'quantity', label: 'Quantity', type: 'number', min: 1, required: true,
          help: 'MySQL rejects the transfer if the source would go below zero (CHECK quantity >= 0).' },
        { name: 'note', label: 'Note', placeholder: 'e.g. typhoon pre-positioning' },
      ];
      const initial: FormValues = dialog.from
        ? { fromWarehouseId: String(dialog.from.warehouseId), itemId: String(dialog.from.itemId),
            toWarehouseId: whOptions.find((o) => o.value !== String(dialog.from!.warehouseId))?.value ?? '' }
        : { toWarehouseId: whOptions[1]?.value ?? '' };
      return <FormDialog title="Stock transfer" fields={fields} initial={initial} submitLabel="Transfer stock" txActive={tx.active} onClose={close}
        onSubmit={async (v) => {
          await kit.runWrite('Stock transfer', () => mysqlApi.transfer({
            fromWarehouseId: num(v.fromWarehouseId), toWarehouseId: num(v.toWarehouseId), itemId: num(v.itemId),
            quantity: num(v.quantity), ...(v.note.trim() ? { note: v.note.trim() } : {}),
          }), (t) => `${t.quantity} × ${t.sku} from ${t.fromCode} to ${t.toCode}`);
        }} />;
    }
    if (dialog.kind === 'stock') {
      const row = dialog.row;
      const fields: FieldDef[] = row
        ? [{ name: 'quantity', label: `Quantity of ${row.sku} at ${row.warehouseCode}`, type: 'number', min: 0, required: true }]
        : [
            { name: 'warehouseId', label: 'Warehouse', type: 'select', options: whOptions },
            { name: 'itemId', label: 'Relief item', type: 'select', options: itemOptions },
            { name: 'quantity', label: 'Quantity', type: 'number', min: 0, required: true },
          ];
      return <FormDialog title={row ? 'Edit stock level' : 'Set stock level'} fields={fields}
        initial={row ? { quantity: String(row.quantity) } : {}} submitLabel="Save stock level" txActive={tx.active} onClose={close}
        onSubmit={async (v) => {
          await kit.runWrite('Set stock level', () => mysqlApi.setStock({
            warehouseId: row ? row.warehouseId : num(v.warehouseId), itemId: row ? row.itemId : num(v.itemId), quantity: num(v.quantity),
          }), (r) => `${r.warehouseCode} ${r.sku} = ${fmtNum(r.quantity)}`);
        }} />;
    }
    if (dialog.kind === 'warehouse') {
      const row = dialog.row;
      const fields: FieldDef[] = [
        { name: 'code', label: 'Code', required: true, placeholder: 'WH-BOH', help: '2–10 uppercase letters, digits or dashes (must be unique).' },
        { name: 'name', label: 'Name', required: true },
        { name: 'region', label: 'Region', required: true },
      ];
      return <FormDialog title={row ? `Edit ${row.code}` : 'New warehouse'} fields={fields}
        initial={row ? { code: row.code, name: row.name, region: row.region } : {}} submitLabel={row ? 'Save changes' : 'Create warehouse'}
        txActive={tx.active} onClose={close}
        onSubmit={async (v) => {
          const body = { code: v.code.trim(), name: v.name.trim(), region: v.region.trim() };
          if (row) await kit.runWrite('Update warehouse', () => mysqlApi.updateWarehouse(row.id, body), (w) => `${w.code} — ${w.name}`);
          else await kit.runWrite('Create warehouse', () => mysqlApi.createWarehouse(body), (w) => `${w.code} — ${w.name}`);
        }} />;
    }
    const row = dialog.row;
    const fields: FieldDef[] = [
      { name: 'sku', label: 'SKU', required: true, placeholder: 'BLANKET', help: 'Uppercase letters, digits or dashes (unique).' },
      { name: 'name', label: 'Name', required: true },
      { name: 'category', label: 'Category', type: 'select', options: CATEGORIES.map((c) => ({ value: c, label: c })) },
      { name: 'unit', label: 'Unit', required: true, placeholder: 'piece' },
    ];
    return <FormDialog title={row ? `Edit ${row.sku}` : 'New relief item'} fields={fields}
      initial={row ? { sku: row.sku, name: row.name, category: row.category, unit: row.unit } : {}} submitLabel={row ? 'Save changes' : 'Create item'}
      txActive={tx.active} onClose={close}
      onSubmit={async (v) => {
        const body = { sku: v.sku.trim(), name: v.name.trim(), category: v.category, unit: v.unit.trim() };
        if (row) await kit.runWrite('Update item', () => mysqlApi.updateItem(row.id, body), (i) => `${i.sku} — ${i.name}`);
        else await kit.runWrite('Create item', () => mysqlApi.createItem(body), (i) => `${i.sku} — ${i.name}`);
      }} />;
  }

  // ---------- columns ----------
  const invCols: Column<InventoryRow>[] = [
    { key: 'wh', header: 'Warehouse', render: (r) => <><strong>{r.warehouseCode}</strong> <span style={{ color: 'var(--ink-3)' }}>{r.warehouseName}</span></> },
    { key: 'item', header: 'Item', render: (r) => <><code>{r.sku}</code> {r.itemName}</> },
    { key: 'qty', header: 'Quantity', numeric: true, render: (r) => (
      <span style={{ color: r.quantity < 50 ? 'var(--danger)' : undefined, fontWeight: 600 }}>{fmtNum(r.quantity)} <small style={{ color: 'var(--ink-3)', fontWeight: 400 }}>{r.unit}</small></span>
    ) },
  ];
  const trCols: Column<Transfer>[] = [
    { key: 'id', header: '#', render: (r) => <code>{r.id}</code> },
    { key: 'route', header: 'Route', render: (r) => <>{r.fromCode} → {r.toCode}</> },
    { key: 'item', header: 'Item', render: (r) => <><code>{r.sku}</code> {r.itemName}</> },
    { key: 'qty', header: 'Quantity', numeric: true, render: (r) => fmtNum(r.quantity) },
    { key: 'note', header: 'Note', render: (r) => r.note ?? '—' },
    { key: 'at', header: 'Time', render: (r) => <span className="mono">{fmtDateTime(r.createdAt)}</span> },
  ];
  const whCols: Column<Warehouse>[] = [
    { key: 'code', header: 'Code', render: (r) => <strong>{r.code}</strong> },
    { key: 'name', header: 'Name', render: (r) => r.name },
    { key: 'region', header: 'Region', render: (r) => r.region },
    { key: 'units', header: 'Units', numeric: true, render: (r) => fmtNum(r.totalUnits) },
  ];
  const itemCols: Column<Item>[] = [
    { key: 'sku', header: 'SKU', render: (r) => <code>{r.sku}</code> },
    { key: 'name', header: 'Name', render: (r) => r.name },
    { key: 'cat', header: 'Category', render: (r) => <span className="badge neutral">{r.category}</span> },
    { key: 'unit', header: 'Unit', render: (r) => r.unit },
    { key: 'units', header: 'In stock', numeric: true, render: (r) => fmtNum(r.totalUnits) },
  ];

  const tabs = [
    { key: 'inventory' as const, label: 'Inventory', count: inventory.length },
    { key: 'transfers' as const, label: 'Transfers', count: transfers.length },
    { key: 'warehouses' as const, label: 'Warehouses', count: warehouses.length },
    { key: 'items' as const, label: 'Relief items', count: items.length },
    { key: 'audit' as const, label: 'Audit trail' },
  ];

  return (
    <div className="db-mysql">
      <header className="page-head">
        <div>
          <div className="eyebrow">MySQL 8 · Relational · Central Command</div>
          <h1>Warehouse inventory &amp; stock transfers</h1>
          <p>Moving stock between warehouses is three SQL statements (subtract, add, record) that must succeed or fail together.</p>
        </div>
        <StatusPill health={health} describe={(h) => `MySQL ${h.version} · ${h.schema}`} />
      </header>

      <TxBar tx={tx} statements={STATEMENTS} disabled={health.state === 'down'} onBegin={kit.begin} onCommit={kit.commit} onRollback={kit.rollback} />

      <div className="layout">
        <div className="stack">
          {data.error && <div className="form-error" role="alert">Could not load data from the MySQL API: {data.error}</div>}
          <StatTiles tiles={[
            { label: 'Warehouses', value: ov?.counts.warehouses ?? '—', committedValue: cov?.counts.warehouses },
            { label: 'Relief items', value: ov?.counts.items ?? '—', committedValue: cov?.counts.items },
            { label: 'Units in stock', value: ov?.counts.totalUnits ?? '—', committedValue: cov?.counts.totalUnits },
            { label: 'Transfers', value: ov?.counts.transfers ?? '—', committedValue: cov?.counts.transfers, note: `${ov?.counts.transfersToday ?? 0} today` },
            { label: 'Low-stock rows', value: ov?.lowStock.length ?? '—', note: 'below 50 units' },
          ]} />

          <section className="panel">
            <Tabs tabs={tabs} current={tab} onChange={setTab} />
            {showState && tab !== 'audit' && <div className="toolbar"><Legend /><span className="hint">{pendingCount(inventory) + pendingCount(warehouses) + pendingCount(items) + pendingCount(transfers)} pending row(s)</span></div>}

            {tab === 'inventory' && <>
              <Toolbar hint="Stock per warehouse and item. Red = below 50 units.">
                <button type="button" className="btn" onClick={() => setDialog({ kind: 'stock' })}>Set stock level</button>
                <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'transfer' })}>New stock transfer</button>
              </Toolbar>
              <DataTable rows={inventory} columns={invCols} rowKey={(r) => `${r.warehouseId}:${r.itemId}`} showState={showState}
                empty={data.loading ? 'Loading…' : 'No inventory rows.'}
                actions={(r) => <>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'transfer', from: r })}>Transfer</button>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'stock', row: r })}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Delete stock row',
                    message: `Remove ${r.sku} from ${r.warehouseCode}? (${fmtNum(r.quantity)} ${r.unit})`,
                    run: () => kit.runWrite('Delete stock row', () => mysqlApi.deleteStock(r.warehouseId, r.itemId), (x) => `${x.sku} removed from ${x.warehouseCode}`) })}>Delete</button>
                </>} />
            </>}

            {tab === 'transfers' && <>
              <Toolbar hint="Every committed transfer. Transfer records are never edited.">
                <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'transfer' })}>New stock transfer</button>
              </Toolbar>
              <DataTable rows={transfers} columns={trCols} rowKey={(r) => String(r.id)} showState={showState} empty="No transfers yet." />
            </>}

            {tab === 'warehouses' && <>
              <Toolbar hint="A warehouse that still holds stock cannot be deleted (foreign key RESTRICT).">
                <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'warehouse' })}>New warehouse</button>
              </Toolbar>
              <DataTable rows={warehouses} columns={whCols} rowKey={(r) => String(r.id)} showState={showState} empty="No warehouses."
                actions={(r) => <>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'warehouse', row: r })}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Delete warehouse',
                    message: `Delete ${r.code} — ${r.name}?`,
                    run: () => kit.runWrite('Delete warehouse', () => mysqlApi.deleteWarehouse(r.id), (w) => `${w.code} deleted`) })}>Delete</button>
                </>} />
            </>}

            {tab === 'items' && <>
              <Toolbar hint="Relief item catalogue.">
                <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'item' })}>New relief item</button>
              </Toolbar>
              <DataTable rows={items} columns={itemCols} rowKey={(r) => String(r.id)} showState={showState} empty="No items."
                actions={(r) => <>
                  <button type="button" className="btn small" onClick={() => setDialog({ kind: 'item', row: r })}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => setDialog({ kind: 'confirm', title: 'Delete relief item',
                    message: `Delete ${r.sku} — ${r.name}?`,
                    run: () => kit.runWrite('Delete item', () => mysqlApi.deleteItem(r.id), (i) => `${i.sku} deleted`) })}>Delete</button>
                </>} />
            </>}

            {tab === 'audit' && <>
              <Toolbar hint="Stored in MySQL table audit_log. Written after COMMIT/ROLLBACK, so rolled-back attempts are kept." />
              <AuditTable rows={audit.rows} error={audit.error} />
            </>}
          </section>

          <Inspector tx={tx} client={mysqlClient} config={INSPECTOR} version={kit.version} />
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
