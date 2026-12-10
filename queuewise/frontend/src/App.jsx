import { useState } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Kiosk from './pages/Kiosk.jsx';
import Display from './pages/Display.jsx';
import TicketStatus from './pages/TicketStatus.jsx';
import CounterConsole from './pages/CounterConsole.jsx';
import History from './pages/History.jsx';
import Statistics from './pages/Statistics.jsx';
import Settings from './pages/Settings.jsx';
import Transactions from './pages/Transactions.jsx';
import DatabaseView, { StatusBar } from './pages/SystemStatus.jsx';

function Guard({ children, admin }) {
  const { user, ready } = useAuth();
  if (!ready) return <p className="muted">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (admin && user.role !== 'admin') return <div className="alert error">Admin role required.</div>;
  return children;
}

function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try { await login('/api/auth/login', form); nav('/counter'); } catch (err) { setError(err.message); }
  };
  return (
    <form className="card auth-box" onSubmit={submit}>
      <h1>Staff login</h1>
      {error && <div className="alert error">{error}</div>}
      <label>Username<input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
      <label>Password<input type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
      <button>Log in</button>
      <p className="muted">Demo: staff / Staff@123 · admin / Admin@123</p>
    </form>
  );
}

export default function App() {
  const { user, logout } = useAuth();
  return (
    <>
      <header className="top">
        <div className="brand">Queue<span>Wise</span></div>
        <nav>
          <NavLink to="/" end>Get a ticket</NavLink>
          <NavLink to="/display">Display board</NavLink>
          <NavLink to="/stats">Statistics</NavLink>
          {user && <NavLink to="/counter">Counter</NavLink>}
          {user && <NavLink to="/history">History</NavLink>}
          {user?.role === 'admin' && <NavLink to="/settings">Settings</NavLink>}
          {user && <NavLink to="/transactions">Transaction demo</NavLink>}
          {user && <NavLink to="/database">Database</NavLink>}
        </nav>
        <div className="who">
          {user ? <><span>{user.name || user.full_name} ({user.role})</span><button className="light" onClick={logout}>Log out</button></>
            : <NavLink to="/login" style={{ color: '#fff' }}>Staff login</NavLink>}
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Kiosk />} />
          <Route path="/display" element={<Display />} />
          <Route path="/ticket/:id" element={<TicketStatus />} />
          <Route path="/stats" element={<Statistics />} />
          <Route path="/counter" element={<Guard><CounterConsole /></Guard>} />
          <Route path="/history" element={<Guard><History /></Guard>} />
          <Route path="/settings" element={<Guard admin><Settings /></Guard>} />
          <Route path="/transactions" element={<Guard><Transactions /></Guard>} />
          <Route path="/database" element={<Guard><DatabaseView /></Guard>} />
          <Route path="/login" element={<Login />} />
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
      <StatusBar />
    </>
  );
}
