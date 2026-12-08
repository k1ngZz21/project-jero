import type { ReactNode } from 'react';
import type { Marked } from '../lib/rowState';

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  numeric?: boolean;
}

const STATE_BADGE: Record<string, ReactNode> = {
  'pending-new': <span className="badge pending">PENDING · NEW</span>,
  'pending-changed': <span className="badge pending">PENDING · CHANGED</span>,
  'pending-deleted': <span className="badge deleted">PENDING · DELETE</span>,
};

/** Table that highlights rows whose state differs between the transaction and committed data. */
export function DataTable<T>({ rows, columns, rowKey, actions, empty, showState }: {
  rows: Marked<T>[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  actions?: (row: Marked<T>) => ReactNode;
  empty: string;
  showState: boolean;
}) {
  if (!rows.length) return <div className="empty">{empty}</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {showState && <th>State</th>}
            {columns.map((c) => <th key={c.key} className={c.numeric ? 'num' : undefined}>{c.header}</th>)}
            {actions && <th className="num"><span className="visually-hidden">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className={row._state !== 'committed' ? `row-${row._state}` : undefined} data-state={row._state}>
              {showState && <td className="state-cell">{STATE_BADGE[row._state] ?? <span className="badge committed">COMMITTED</span>}</td>}
              {columns.map((c) => <td key={c.key} className={c.numeric ? 'num' : undefined}>{c.render(row)}</td>)}
              {actions && <td className="actions">{row._state === 'pending-deleted' ? null : actions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
