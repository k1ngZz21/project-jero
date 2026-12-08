// Generic JSON client for ONE ReliefNet API. It knows nothing about any database:
// each dashboard creates its own client bound to its own API base URL.

export interface Meta {
  pending?: boolean;
  committed?: boolean;
  txId?: string;
  view?: 'inside-transaction' | 'committed';
}

export interface TxFailure {
  txId: string;
  status: string;
  autoRolledBack?: boolean;
  reason?: string;
}

export interface TimelineEntry {
  at: string;
  type: 'BEGIN' | 'OPERATION' | 'COMMIT' | 'ROLLBACK' | 'EXPIRED';
  statement?: string;
  operation?: string;
  summary?: string;
  status: string;
  reason?: string;
  error?: string;
}

export interface TxOperation {
  at: string;
  operation: string;
  summary: string;
  status: 'pending' | 'committed' | 'rolled_back';
}

export interface TxView {
  txId: string;
  status: 'active' | 'committed' | 'rolled_back' | 'expired';
  startedAt: string;
  lastActivityAt: string;
  endedAt: string | null;
  idleExpiresAt: string | null;
  reason: string | null;
  operationCount: number;
  operations?: TxOperation[];
  timeline?: TimelineEntry[];
  before?: unknown;
  after?: unknown;
  diff?: unknown;
}

export interface TxCredentials {
  id: string;
  token: string;
}

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
    public transaction?: TxFailure,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export interface Result<T> {
  data: T;
  meta?: Meta;
}

type View = 'tx' | 'committed';

export interface HttpClient {
  readonly baseUrl: string;
  /** Sends the request; with view 'tx' (default) the open transaction's headers are attached. */
  request<T>(method: string, path: string, opts?: { body?: unknown; view?: View }): Promise<Result<T>>;
  setTx(tx: TxCredentials | null): void;
  getTx(): TxCredentials | null;
  tx: {
    begin(): Promise<TxView & { txToken: string }>;
    get(): Promise<TxView>;
    commit(): Promise<TxView>;
    rollback(): Promise<TxView>;
    lens<T>(): Promise<{ txId: string; inside: T; committed: T }>;
    injectFailure(body?: Record<string, unknown>): Promise<never>;
  };
}

export function createHttpClient(baseUrl: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): HttpClient {
  let current: TxCredentials | null = null;

  async function request<T>(method: string, path: string, { body, view = 'tx' }: { body?: unknown; view?: View } = {}): Promise<Result<T>> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (view === 'tx' && current) {
      headers['X-Tx-Id'] = current.id;
      headers['X-Tx-Token'] = current.token;
    }
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiRequestError(0, 'API_UNREACHABLE', `Cannot reach ${baseUrl}. Is this API running?`);
    }
    const json = await res.json().catch(() => null);
    if (!json || typeof json.ok !== 'boolean') {
      throw new ApiRequestError(res.status, 'BAD_RESPONSE', `Unexpected response from ${baseUrl}${path} (HTTP ${res.status})`);
    }
    if (!json.ok) {
      throw new ApiRequestError(res.status, json.error?.code ?? 'ERROR', json.error?.message ?? 'Request failed', json.error?.details, json.transaction);
    }
    return { data: json.data as T, meta: json.meta };
  }

  /** Transaction-control routes carry the id in the path and the token in X-Tx-Token. */
  async function txCall<T>(method: string, suffix: string, body?: unknown): Promise<T> {
    if (!current) throw new ApiRequestError(0, 'NO_TRANSACTION', 'No transaction is open');
    const headers: Record<string, string> = { 'X-Tx-Token': current.token };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}/tx/${current.id}${suffix}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiRequestError(0, 'API_UNREACHABLE', `Cannot reach ${baseUrl}. Is this API running?`);
    }
    const json = await res.json().catch(() => null);
    if (!json?.ok) {
      throw new ApiRequestError(res.status, json?.error?.code ?? 'BAD_RESPONSE', json?.error?.message ?? `HTTP ${res.status}`, json?.error?.details, json?.transaction);
    }
    return json.data as T;
  }

  return {
    baseUrl,
    request,
    setTx: (tx) => { current = tx; },
    getTx: () => current,
    tx: {
      begin: async () => (await request<TxView & { txToken: string }>('POST', '/tx/begin', { view: 'committed' })).data,
      get: () => txCall<TxView>('GET', ''),
      commit: () => txCall<TxView>('POST', '/commit'),
      rollback: () => txCall<TxView>('POST', '/rollback'),
      lens: <T,>() => txCall<{ txId: string; inside: T; committed: T }>('GET', '/lens'),
      injectFailure: (body = {}) => txCall<never>('POST', '/inject-failure', body),
    },
  };
}

/** A row of an API's audit_log (each API keeps its own, in its own database). */
export interface AuditEntry {
  id: number | string;
  _id?: string;
  txId: string | null;
  event: string;
  outcome: string;
  detail: Record<string, unknown> | null;
  createdAt: string;
}
