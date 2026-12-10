export default function TxLog({ steps }) {
  return (
    <ol className="log">
      {steps.map((s) => (
        <li key={s.n} className={s.ok ? '' : 'fail'}>
          <b>{s.n}. {s.step}</b> <span className="muted">+{s.ms} ms</span>
          {s.detail && <div>{s.detail}</div>}
        </li>
      ))}
    </ol>
  );
}

export function BeforeAfter({ before, after }) {
  return (
    <table className="diff">
      <thead><tr><th>Database value</th><th>Before</th><th>After</th></tr></thead>
      <tbody>
        {Object.keys(before).map((k) => {
          const changed = JSON.stringify(before[k]) !== JSON.stringify(after[k]);
          return (
            <tr key={k}>
              <td>{k}</td>
              <td>{String(before[k] ?? '—')}</td>
              <td className={changed ? 'changed' : ''}>{String(after[k] ?? '—')}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
