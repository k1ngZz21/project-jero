import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ReportIncident from './pages/ReportIncident.jsx';
import Incidents from './pages/Incidents.jsx';
import IncidentDetail from './pages/IncidentDetail.jsx';
import Responders from './pages/Responders.jsx';
import Resources from './pages/Resources.jsx';
import Assignments from './pages/Assignments.jsx';
import Transactions from './pages/Transactions.jsx';
import { Login, Register } from './pages/Auth.jsx';
import DatabaseView, { StatusBar } from './pages/SystemStatus.jsx';

export const isDispatcher = (u) => u && ['dispatcher', 'admin'].includes(u.role);

function Guard({ children, dispatcher }) {
  const { user, ready } = useAuth();
  if (!ready) return <p className="muted">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (dispatcher && !isDispatcher(user)) return <div className="alert error">Dispatcher or admin role required.</div>;
  return children;
}

export default function App() {
  const { user, logout } = useAuth();
  return (
    <div className="shell">
      <aside className="side">
        <div className="logo">Rescue<span>Link</span><small>Emergency coordination</small></div>
        <NavLink to="/" end>Operations board</NavLink>
        <NavLink to="/report">Report emergency</NavLink>
        <NavLink to="/incidents">Incidents</NavLink>
        <NavLink to="/responders">Responders</NavLink>
        <NavLink to="/resources">Resources</NavLink>
        <NavLink to="/assignments">Assignments</NavLink>
        {isDispatcher(user) && <NavLink to="/transactions">Transaction demo</NavLink>}
        {isDispatcher(user) && <NavLink to="/database">Database</NavLink>}
        <div className="who">
          {user ? (
            <>
              <div>{user.full_name}</div>
              <div className="mono">{user.role}</div>
              <button className="ghost" style={{ marginTop: '.5rem' }} onClick={logout}>Log out</button>
            </>
          ) : <NavLink to="/login">Log in</NavLink>}
        </div>
      </aside>
      <main>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/report" element={<Guard><ReportIncident /></Guard>} />
          <Route path="/incidents" element={<Incidents />} />
          <Route path="/incidents/:id" element={<IncidentDetail />} />
          <Route path="/responders" element={<Responders />} />
          <Route path="/resources" element={<Resources />} />
          <Route path="/assignments" element={<Assignments />} />
          <Route path="/transactions" element={<Guard dispatcher><Transactions /></Guard>} />
          <Route path="/database" element={<Guard dispatcher><DatabaseView /></Guard>} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
      <StatusBar />
    </div>
  );
}
