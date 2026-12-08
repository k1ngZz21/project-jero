// Client for the MySQL API ONLY (Central Command). Used exclusively by the MySQL dashboard.
import { createHttpClient, type AuditEntry } from './http';

export const mysqlClient = createHttpClient(import.meta.env.VITE_MYSQL_API_URL ?? 'http://127.0.0.1:4001/api/mysql');

type View = 'tx' | 'committed';

export interface Warehouse { id: number; code: string; name: string; region: string; totalUnits: number; itemTypes: number }
export interface Item { id: number; sku: string; name: string; category: string; unit: string; totalUnits: number }
export interface InventoryRow {
  warehouseId: number; warehouseCode: string; warehouseName: string;
  itemId: number; sku: string; itemName: string; unit: string; quantity: number;
}
export interface Transfer {
  id: number; fromCode: string; toCode: string; sku: string; itemName: string; quantity: number; note: string | null; createdAt: string;
}
export interface MysqlOverview {
  counts: { warehouses: number; items: number; totalUnits: number; transfers: number; transfersToday: number };
  lowStock: { warehouseCode: string; sku: string; itemName: string; quantity: number }[];
  unitsByCategory: { category: string; units: number }[];
  activeTransactions: number;
}
export interface MysqlHealth { service: string; status: string; version: string; schema: string; activeTransactions: number }
export type { AuditEntry } from './http';

const c = mysqlClient;
export const mysqlApi = {
  health: () => c.request<MysqlHealth>('GET', '/health', { view: 'committed' }),
  overview: (view: View = 'tx') => c.request<MysqlOverview>('GET', '/overview', { view }),
  warehouses: (view: View = 'tx') => c.request<Warehouse[]>('GET', '/warehouses', { view }),
  createWarehouse: (body: { code: string; name: string; region: string }) => c.request<Warehouse>('POST', '/warehouses', { body }),
  updateWarehouse: (id: number, body: Partial<{ code: string; name: string; region: string }>) => c.request<Warehouse>('PUT', `/warehouses/${id}`, { body }),
  deleteWarehouse: (id: number) => c.request<Warehouse>('DELETE', `/warehouses/${id}`),
  items: (view: View = 'tx') => c.request<Item[]>('GET', '/items', { view }),
  createItem: (body: { sku: string; name: string; category: string; unit: string }) => c.request<Item>('POST', '/items', { body }),
  updateItem: (id: number, body: Partial<{ sku: string; name: string; category: string; unit: string }>) => c.request<Item>('PUT', `/items/${id}`, { body }),
  deleteItem: (id: number) => c.request<Item>('DELETE', `/items/${id}`),
  inventory: (view: View = 'tx') => c.request<InventoryRow[]>('GET', '/inventory', { view }),
  setStock: (body: { warehouseId: number; itemId: number; quantity: number }) => c.request<InventoryRow>('PUT', '/inventory', { body }),
  deleteStock: (warehouseId: number, itemId: number) => c.request<InventoryRow>('DELETE', `/inventory/${warehouseId}/${itemId}`),
  transfers: (view: View = 'tx') => c.request<Transfer[]>('GET', '/transfers', { view }),
  transfer: (body: { fromWarehouseId: number; toWarehouseId: number; itemId: number; quantity: number; note?: string }) =>
    c.request<Transfer>('POST', '/transfers', { body }),
  audit: () => c.request<AuditEntry[]>('GET', '/audit?limit=100', { view: 'committed' }),
};
