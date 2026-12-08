// Client for the MongoDB API ONLY (Field Reports). Used exclusively by the MongoDB dashboard.
import { createHttpClient, type AuditEntry } from './http';

export const mongoClient = createHttpClient(import.meta.env.VITE_MONGO_API_URL ?? 'http://127.0.0.1:4003/api/mongo');

type View = 'tx' | 'committed';
export type { AuditEntry };

export const INCIDENT_TYPES = ['flood', 'fire', 'typhoon', 'earthquake', 'landslide'] as const;
export const INCIDENT_STATUSES = ['reported', 'approved', 'dispatched', 'closed'] as const;
export const DISPATCH_STATUSES = ['en_route', 'delivered', 'cancelled'] as const;

export interface Incident {
  _id: string;
  type: string;
  title: string;
  location: { barangay: string; municipality: string; coordinates?: { lat: number; lng: number } };
  severity: number;
  status: string;
  affectedFamilies?: number;
  details?: Record<string, string | number | boolean>;
  needs?: { item: string; quantity: number }[];
  timeline: { at: string; action: string; by?: string; note?: string }[];
  reportedAt: string;
  dispatchCount: number;
  packsDispatched: number;
}
export interface Dispatch { _id: string; incidentId: string; packs: number; vehicle: string; team: string; status: string; notes?: string; dispatchedAt: string }
export interface MongoOverview {
  counts: { incidents: number; affectedFamilies: number; dispatches: number; packsDispatched: number };
  byStatus: { status: string; count: number }[];
  byType: { type: string; count: number }[];
  activeTransactions: number;
}
export interface MongoHealth { service: string; status: string; version: string; replicaSet: string; member: string; dbName: string; transactionsSupported: boolean; activeTransactions: number }

export interface IncidentInput {
  type: string;
  title: string;
  location: { barangay: string; municipality: string };
  severity: number;
  affectedFamilies?: number;
  details?: Record<string, string | number | boolean>;
  needs?: { item: string; quantity: number }[];
}

const c = mongoClient;
export const mongoApi = {
  health: () => c.request<MongoHealth>('GET', '/health', { view: 'committed' }),
  overview: (view: View = 'tx') => c.request<MongoOverview>('GET', '/overview', { view }),
  incidents: (view: View = 'tx') => c.request<Incident[]>('GET', '/incidents', { view }),
  createIncident: (body: IncidentInput) => c.request<Incident>('POST', '/incidents', { body }),
  updateIncident: (id: string, body: Partial<IncidentInput & { status: string }>) => c.request<Incident>('PUT', `/incidents/${id}`, { body }),
  deleteIncident: (id: string) => c.request<Incident>('DELETE', `/incidents/${id}`),
  dispatch: (id: string, body: { packs: number; vehicle: string; team: string; notes?: string }) =>
    c.request<Dispatch>('POST', `/incidents/${id}/dispatch`, { body }),
  dispatches: (view: View = 'tx') => c.request<Dispatch[]>('GET', '/dispatches', { view }),
  updateDispatch: (id: string, body: { status?: string; notes?: string }) => c.request<Dispatch>('PUT', `/dispatches/${id}`, { body }),
  deleteDispatch: (id: string) => c.request<Dispatch>('DELETE', `/dispatches/${id}`),
  audit: () => c.request<AuditEntry[]>('GET', '/audit?limit=100', { view: 'committed' }),
};
