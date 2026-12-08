// Client for the SQLite API ONLY (Evacuation Center Kiosk). Used exclusively by the SQLite dashboard.
import { createHttpClient, type AuditEntry } from './http';

export const sqliteClient = createHttpClient(import.meta.env.VITE_SQLITE_API_URL ?? 'http://127.0.0.1:4002/api/sqlite');

type View = 'tx' | 'committed';
export type { AuditEntry };

export interface Family { id: number; familyCode: string; headName: string; members: number; barangay: string; packsToday: number; packsTotal: number }
export interface Pack { packType: string; label: string; quantity: number; updatedAt: string }
export interface Distribution { id: number; familyId: number; familyCode: string; headName: string; packType: string; quantity: number; day: string; issuedAt: string }
export interface SqliteOverview {
  counts: { families: number; people: number; packsInStock: number; distributionsToday: number; familiesServedToday: number };
  packs: Pack[];
  issuedTodayByPack: { packType: string; issued: number }[];
  day: string;
  activeTransactions: number;
}
export interface SqliteHealth { service: string; status: string; version: string; file: string; journalMode: string; activeTransactions: number }

const c = sqliteClient;
export const sqliteApi = {
  health: () => c.request<SqliteHealth>('GET', '/health', { view: 'committed' }),
  overview: (view: View = 'tx') => c.request<SqliteOverview>('GET', '/overview', { view }),
  families: (view: View = 'tx') => c.request<Family[]>('GET', '/families', { view }),
  createFamily: (body: { familyCode: string; headName: string; members: number; barangay: string }) => c.request<Family>('POST', '/families', { body }),
  updateFamily: (id: number, body: Partial<{ familyCode: string; headName: string; members: number; barangay: string }>) =>
    c.request<Family>('PUT', `/families/${id}`, { body }),
  deleteFamily: (id: number) => c.request<Family>('DELETE', `/families/${id}`),
  packs: (view: View = 'tx') => c.request<Pack[]>('GET', '/packs', { view }),
  createPack: (body: { packType: string; label: string; quantity: number }) => c.request<Pack>('POST', '/packs', { body }),
  updatePack: (packType: string, body: { label?: string; quantity?: number }) => c.request<Pack>('PUT', `/packs/${packType}`, { body }),
  deletePack: (packType: string) => c.request<Pack>('DELETE', `/packs/${packType}`),
  distributions: (view: View = 'tx') => c.request<Distribution[]>('GET', '/distributions', { view }),
  issue: (body: { familyId: number; packType: string; quantity?: number }) => c.request<Distribution>('POST', '/distributions', { body }),
  cancelDistribution: (id: number) => c.request<Distribution>('DELETE', `/distributions/${id}`),
  audit: () => c.request<AuditEntry[]>('GET', '/audit?limit=100', { view: 'committed' }),
};
