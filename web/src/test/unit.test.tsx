import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHttpClient, ApiRequestError } from '../api/http';
import { markRows } from '../lib/rowState';
import { parseDetails, parseNeeds } from '../pages/MongoDashboard';
import { TxBar } from '../components/TxBar';
import type { TransactionController } from '../hooks/useTransaction';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('HTTP client', () => {
  it('attaches transaction headers only while a transaction is set, and never to committed reads', async () => {
    const fetchMock = vi.fn(async () => json({ ok: true, data: [] }));
    const c = createHttpClient('http://api.test/x', fetchMock as unknown as typeof fetch);
    await c.request('GET', '/rows');
    c.setTx({ id: 'T1', token: 'K1' });
    await c.request('POST', '/rows', { body: { a: 1 } });
    await c.request('GET', '/rows', { view: 'committed' });
    const headers = fetchMock.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].headers as Record<string, string>);
    expect(headers[0]['X-Tx-Id']).toBeUndefined();
    expect(headers[1]).toMatchObject({ 'X-Tx-Id': 'T1', 'X-Tx-Token': 'K1', 'Content-Type': 'application/json' });
    expect(headers[2]['X-Tx-Id']).toBeUndefined();
  });

  it('turns an error envelope into ApiRequestError, keeping the transaction info', async () => {
    const c = createHttpClient('http://api.test/x', (async () => json({
      ok: false, error: { code: 'CHECK_CONSTRAINT_VIOLATED', message: 'violated' },
      transaction: { txId: 'T1', status: 'rolled_back', autoRolledBack: true },
    }, 422)) as unknown as typeof fetch);
    const err = await c.request('POST', '/transfers', { body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 422, code: 'CHECK_CONSTRAINT_VIOLATED', transaction: { autoRolledBack: true } });
  });

  it('reports an unreachable API clearly', async () => {
    const c = createHttpClient('http://api.test/x', (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch);
    await expect(c.request('GET', '/health')).rejects.toMatchObject({ code: 'API_UNREACHABLE' });
  });

  it('sends the token (not the id) to /tx/:id routes', async () => {
    const fetchMock = vi.fn(async () => json({ ok: true, data: { status: 'committed' } }));
    const c = createHttpClient('http://api.test/x', fetchMock as unknown as typeof fetch);
    c.setTx({ id: 'T9', token: 'K9' });
    await c.tx.commit();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://api.test/x/tx/T9/commit');
    expect(init.headers).toEqual({ 'X-Tx-Token': 'K9' });
  });
});

describe('row state marking', () => {
  it('marks new, changed, deleted and unchanged rows', () => {
    const committed = [{ id: 1, q: 5 }, { id: 2, q: 5 }, { id: 3, q: 5 }];
    const inside = [{ id: 1, q: 5 }, { id: 2, q: 9 }, { id: 4, q: 1 }];
    const marked = markRows(inside, committed, (r) => String(r.id));
    expect(Object.fromEntries(marked.map((r) => [r.id, r._state]))).toEqual({
      1: 'committed', 2: 'pending-changed', 4: 'pending-new', 3: 'pending-deleted',
    });
  });
  it('treats everything as committed when no transaction is open', () => {
    expect(markRows([{ id: 1 }], undefined, (r) => String(r.id))[0]._state).toBe('committed');
  });
});

describe('MongoDB form parsing', () => {
  it('keeps numbers and booleans typed in flexible details', () => {
    expect(parseDetails('waterLevelCm = 120\nroadsPassable = false\ncenter = Mabini ES')).toEqual({ waterLevelCm: 120, roadsPassable: false, center: 'Mabini ES' });
    expect(() => parseDetails('nonsense')).toThrow(/line 1/);
  });
  it('parses needs lines', () => {
    expect(parseNeeds('Family food pack = 80\nWater = 10')).toEqual([{ item: 'Family food pack', quantity: 80 }, { item: 'Water', quantity: 10 }]);
    expect(() => parseNeeds('Water = lots')).toThrow(/line 1/);
  });
});

describe('TxBar', () => {
  const statements = { begin: 'START TRANSACTION', commit: 'COMMIT', rollback: 'ROLLBACK' };
  const base = { result: null, refresh: vi.fn(), handleError: vi.fn(), clearResult: vi.fn(), begin: vi.fn(), commit: vi.fn(), rollback: vi.fn() };

  it('offers only "Start transaction" in autocommit mode', () => {
    const tx = { ...base, phase: 'idle', active: false, view: null, secondsLeft: null } as unknown as TransactionController;
    render(<TxBar tx={tx} statements={statements} onBegin={vi.fn()} onCommit={vi.fn()} onRollback={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Start transaction' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Commit' })).toBeNull();
  });

  it('shows pending count, countdown, Commit and Rollback while active', () => {
    const tx = { ...base, phase: 'active', active: true, secondsLeft: 8,
      view: { txId: 'abcdef1234', status: 'active', operationCount: 2 } } as unknown as TransactionController;
    render(<TxBar tx={tx} statements={statements} onBegin={vi.fn()} onCommit={vi.fn()} onRollback={vi.fn()} />);
    expect(screen.getByText(/2 pending changes/)).toBeInTheDocument();
    expect(screen.getByText('8s')).toHaveClass('low');
    expect(screen.getByRole('button', { name: 'Commit' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Rollback' })).toBeEnabled();
  });
});

describe('UI ↔ API separation', () => {
  const src = (f: string) => readFileSync(resolve(__dirname, '..', f), 'utf8');
  const apiImports = (code: string) => [...code.matchAll(/from '\.\.\/api\/(\w+)'/g)].map((m) => m[1]).filter((m) => m !== 'http');

  it.each([
    ['pages/MysqlDashboard.tsx', 'mysql'],
    ['pages/SqliteDashboard.tsx', 'sqlite'],
    ['pages/MongoDashboard.tsx', 'mongo'],
  ])('%s imports only the %s API client', (file, api) => {
    expect(apiImports(src(file))).toEqual([api]);
  });

  it('each API module targets its own port', () => {
    expect(src('api/mysql.ts')).toContain('127.0.0.1:4001/api/mysql');
    expect(src('api/sqlite.ts')).toContain('127.0.0.1:4002/api/sqlite');
    expect(src('api/mongo.ts')).toContain('127.0.0.1:4003/api/mongo');
  });
});
