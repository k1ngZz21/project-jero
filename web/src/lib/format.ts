import { ApiRequestError } from '../api/http';

export const fmtNum = (n: number | null | undefined) => (n ?? 0).toLocaleString('en-PH');

export const fmtTime = (iso: string | Date) =>
  new Date(iso).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export const shortId = (id: string) => id.slice(0, 8);

/** Turns an API error into a title + readable message (with field details if any). */
export function describeError(err: unknown): { title: string; message: string; code?: string; fields?: string[] } {
  if (err instanceof ApiRequestError) {
    const fields = Array.isArray(err.details)
      ? (err.details as { path: string; message: string }[]).map((d) => `${d.path}: ${d.message}`)
      : undefined;
    return { title: humanCode(err.code), message: err.message, code: err.code, fields };
  }
  return { title: 'Unexpected error', message: err instanceof Error ? err.message : String(err) };
}

const humanCode = (code: string) =>
  code.toLowerCase().split('_').map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
