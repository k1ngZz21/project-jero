import { useEffect, useRef, useState, type FormEvent } from 'react';
import { describeError } from '../lib/format';

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'select' | 'textarea';
  options?: { value: string; label: string }[];
  required?: boolean;
  min?: number;
  max?: number;
  help?: string;
  placeholder?: string;
}

export type FormValues = Record<string, string>;

interface Props {
  title: string;
  fields: FieldDef[];
  initial?: FormValues;
  submitLabel: string;
  txActive: boolean;
  onSubmit: (values: FormValues) => Promise<void>;
  onClose: () => void;
}

/**
 * Modal form. The submit result is reported only after the API answers.
 * Validation errors from the API are shown field by field.
 */
export function FormDialog({ title, fields, initial = {}, submitLabel, txActive, onSubmit, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<FormValues>(() =>
    Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.type === 'select' ? f.options?.[0]?.value ?? '' : '')])));
  const [error, setError] = useState<ReturnType<typeof describeError> | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSubmit(values);
      onClose();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-labelledby="dialog-title">
      <form onSubmit={submit} noValidate>
        <div className="dialog-head">
          <h2 id="dialog-title">{title}</h2>
          <button type="button" className="btn ghost small" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="dialog-body">
          <div className={`dialog-note${txActive ? ' pending' : ''}`}>
            {txActive
              ? 'Inside the open transaction: this change stays PENDING until you commit, and disappears if you roll back.'
              : 'No transaction open: this change is saved immediately (autocommit).'}
          </div>
          {fields.map((f) => (
            <div className="field" key={f.name}>
              <label htmlFor={`f-${f.name}`}>{f.label}{f.required && ' *'}</label>
              {f.type === 'select' ? (
                <select id={`f-${f.name}`} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                  {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea id={`f-${f.name}`} value={values[f.name]} placeholder={f.placeholder}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
              ) : (
                <input id={`f-${f.name}`} type={f.type ?? 'text'} value={values[f.name]} min={f.min} max={f.max} placeholder={f.placeholder}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
              )}
              {f.help && <span className="help">{f.help}</span>}
            </div>
          ))}
          {error && (
            <div className="form-error" role="alert">
              <strong>{error.title}:</strong> {error.message}
              {error.fields && <ul>{error.fields.map((m) => <li key={m}>{m}</li>)}</ul>}
            </div>
          )}
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Saving…' : submitLabel}</button>
        </div>
      </form>
    </dialog>
  );
}

/** Small confirmation dialog for deletes. */
export function ConfirmDialog({ title, message, confirmLabel, txActive, onConfirm, onClose }: {
  title: string; message: string; confirmLabel: string; txActive: boolean; onConfirm: () => Promise<void>; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<ReturnType<typeof describeError> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-labelledby="confirm-title">
      <div className="dialog-head"><h2 id="confirm-title">{title}</h2></div>
      <div className="dialog-body">
        <p style={{ margin: 0 }}>{message}</p>
        <div className={`dialog-note${txActive ? ' pending' : ''}`}>
          {txActive ? 'The delete stays pending until you commit.' : 'No transaction open: the delete is saved immediately.'}
        </div>
        {error && <div className="form-error" role="alert"><strong>{error.title}:</strong> {error.message}</div>}
      </div>
      <div className="dialog-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn solid-danger" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await onConfirm(); onClose(); } catch (err) { setError(describeError(err)); } finally { setBusy(false); }
        }}>{busy ? 'Working…' : confirmLabel}</button>
      </div>
    </dialog>
  );
}
