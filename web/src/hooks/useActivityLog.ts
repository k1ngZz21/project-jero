import { useCallback, useState } from 'react';

export type LogKind = 'success' | 'error' | 'info' | 'tx';
export interface LogEntry { id: number; at: Date; kind: LogKind; text: string; detail?: string }

let seq = 1;

/** In-browser activity feed for one dashboard (the persistent record is the API's audit_log). */
export function useActivityLog(limit = 100) {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const add = useCallback((kind: LogKind, text: string, detail?: string) => {
    setEntries((all) => [{ id: seq++, at: new Date(), kind, text, detail }, ...all].slice(0, limit));
  }, [limit]);
  return { entries, add };
}
