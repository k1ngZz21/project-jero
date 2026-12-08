import { lazy, Suspense } from 'react';
import { NavLink, Route, Routes, Link } from 'react-router-dom';
import Home from './pages/Home';

const MysqlDashboard = lazy(() => import('./pages/MysqlDashboard'));
const SqliteDashboard = lazy(() => import('./pages/SqliteDashboard'));
const MongoDashboard = lazy(() => import('./pages/MongoDashboard'));

// The shell itself makes no API calls: on a dashboard page, the browser talks only to that
// dashboard's API. Connection status is shown by each dashboard (and on the overview page).
export default function App() {
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true">RN</span>
          <span><span className="brand-name">ReliefNet</span><br /><span className="brand-sub">Disaster relief logistics</span></span>
        </Link>
        <nav className="nav" aria-label="Databases">
          <div className="nav-label">Dashboards</div>
          <NavLink to="/mysql"><span className="nav-swatch" style={{ background: 'var(--mysql)' }} /><span className="nav-db">Central Command<small>MySQL · API :4001</small></span></NavLink>
          <NavLink to="/sqlite"><span className="nav-swatch" style={{ background: 'var(--sqlite)' }} /><span className="nav-db">Evacuation Kiosk<small>SQLite · API :4002</small></span></NavLink>
          <NavLink to="/mongo"><span className="nav-swatch" style={{ background: 'var(--mongo)' }} /><span className="nav-db">Field Reports<small>MongoDB · API :4003</small></span></NavLink>
        </nav>
        <div className="sidebar-foot">
          Three databases, three APIs, three dashboards. Each transaction runs inside one database only.
        </div>
      </aside>
      <main className="main">
        <Suspense fallback={<div className="empty">Loading…</div>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/mysql" element={<MysqlDashboard />} />
            <Route path="/sqlite" element={<SqliteDashboard />} />
            <Route path="/mongo" element={<MongoDashboard />} />
            <Route path="*" element={<div className="callout">Page not found. <Link to="/">Back to overview</Link></div>} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}
