// Overview page: the only page that contacts all three APIs, and only their /health endpoints.
import { Link } from 'react-router-dom';
import { useHealth, type HealthState } from '../hooks/useHealth';
import { mysqlApi } from '../api/mysql';
import { sqliteApi } from '../api/sqlite';
import { mongoApi } from '../api/mongo';

function Conn<T>({ h, text }: { h: HealthState<T>; text: (i: T) => string }) {
  if (h.state === 'checking') return <span className="status"><span className="dot checking" />Checking…</span>;
  if (h.state === 'down') return <span className="status" title={h.reason}><span className="dot down" />API not reachable</span>;
  return <span className="status"><span className="dot up" />{text(h.info)}</span>;
}

export default function Home() {
  const mysql = useHealth(mysqlApi.health);
  const sqlite = useHealth(sqliteApi.health);
  const mongo = useHealth(mongoApi.health);
  return (
    <div>
      <header className="page-head">
        <div>
          <div className="eyebrow">ReliefNet</div>
          <h1>Disaster relief logistics on three databases</h1>
          <p>Each part of the operation uses the database that fits it best. Every dashboard talks to its own API,
            and every API talks to exactly one database.</p>
        </div>
      </header>

      <div className="home-grid">
        <Link to="/mysql" className="db-card db-mysql">
          <span className="role">Central Command · MySQL 8</span>
          <h2>Warehouse inventory &amp; stock transfers</h2>
          <p>Relational tables with foreign keys and CHECK constraints keep stock counts exact across warehouses.</p>
          <dl><dt>Transaction</dt><dd>Move stock between warehouses</dd><dt>Statements</dt><dd><code>START TRANSACTION · COMMIT · ROLLBACK</code></dd></dl>
          <Conn h={mysql} text={(i) => `MySQL ${i.version}`} />
        </Link>
        <Link to="/sqlite" className="db-card db-sqlite">
          <span className="role">Evacuation Kiosk · SQLite</span>
          <h2>Families &amp; relief pack distribution</h2>
          <p>A single local database file: works on a laptop at an evacuation center without any server.</p>
          <dl><dt>Transaction</dt><dd>Issue a relief pack to a family</dd><dt>Statements</dt><dd><code>BEGIN IMMEDIATE · COMMIT · ROLLBACK</code></dd></dl>
          <Conn h={sqlite} text={(i) => `SQLite ${i.version}`} />
        </Link>
        <Link to="/mongo" className="db-card db-mongo">
          <span className="role">Field Reports · MongoDB 7</span>
          <h2>Incident reports &amp; dispatches</h2>
          <p>Flexible documents: a flood report and a fire report store different fields, plus nested needs and timelines.</p>
          <dl><dt>Transaction</dt><dd>Approve an incident and dispatch supplies</dd><dt>Calls</dt><dd><code>startTransaction · commitTransaction · abortTransaction</code></dd></dl>
          <Conn h={mongo} text={(i) => `MongoDB ${i.version} · ${i.replicaSet}`} />
        </Link>
      </div>

      <div className="callout">
        <strong>How to read the dashboards.</strong> Without a transaction, each change is saved immediately. After
        <em> Start transaction</em>, changes are made inside the database transaction but are not visible to anyone else:
        they appear highlighted as <span className="badge pending">PENDING</span> until you <strong>Commit</strong> (saved) or
        <strong> Rollback</strong> (discarded). If any change fails, the database rejects it and the whole transaction is rolled back.
        Transactions never span two databases.
      </div>
    </div>
  );
}
