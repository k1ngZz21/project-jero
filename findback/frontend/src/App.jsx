import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Home from './pages/Home.jsx';
import Browse from './pages/Browse.jsx';
import Report from './pages/Report.jsx';
import ItemDetail from './pages/ItemDetail.jsx';
import History from './pages/History.jsx';
import AdminClaims from './pages/AdminClaims.jsx';
import Transactions from './pages/Transactions.jsx';
import { Login, Register } from './pages/Auth.jsx';
import DatabaseView, { StatusBar } from './pages/SystemStatus.jsx';

function RequireAuth({ children, admin }) {
  const { user, ready } = useAuth();
  if (!ready) return <p className="muted">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (admin && user.role !== 'admin') return <div className="alert error">This page is for FindBack admins.</div>;
  return children;
}

export default function App() {
  const { user, logout } = useAuth();
  return (
    <>
      <header className="topbar">
        <NavLink to="/" className="brand">Find<span>Back</span></NavLink>
        <nav>
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/browse">Browse</NavLink>
          <NavLink to="/report">Report item</NavLink>
          {user && <NavLink to="/history">My history</NavLink>}
          {user?.role === 'admin' && <NavLink to="/admin/claims">Claims review</NavLink>}
          {user?.role === 'admin' && <NavLink to="/transactions">Transaction demo</NavLink>}
          {user?.role === 'admin' && <NavLink to="/database">Database</NavLink>}
        </nav>
        <div className="who">
          {user ? (
            <>
              <span>{user.full_name} ({user.role})</span>
              <button className="secondary" style={{ color: '#fff', borderColor: '#fff' }} onClick={logout}>Log out</button>
            </>
          ) : (
            <NavLink to="/login" style={{ color: '#fff' }}>Log in</NavLink>
          )}
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/browse" element={<Browse />} />
          <Route path="/items/:kind/:id" element={<ItemDetail />} />
          <Route path="/report" element={<RequireAuth><Report /></RequireAuth>} />
          <Route path="/history" element={<RequireAuth><History /></RequireAuth>} />
          <Route path="/admin/claims" element={<RequireAuth admin><AdminClaims /></RequireAuth>} />
          <Route path="/transactions" element={<RequireAuth admin><Transactions /></RequireAuth>} />
          <Route path="/database" element={<RequireAuth admin><DatabaseView /></RequireAuth>} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
      <StatusBar />
    </>
  );
}
