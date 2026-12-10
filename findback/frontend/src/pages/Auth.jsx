import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await login('/api/auth/login', form);
      nav('/');
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <form className="panel auth-box" onSubmit={submit}>
      <h2>Log in to FindBack</h2>
      {error && <div className="alert error">{error}</div>}
      <label>Email<input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
      <label>Password<input type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
      <button>Log in</button>
      <p className="muted">No account? <Link to="/register">Register</Link></p>
      <p className="muted">Demo: admin@findback.local / Admin@123 · maria@findback.local / User@1234</p>
    </form>
  );
}

export function Register() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', password: '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await login('/api/auth/register', { ...form, phone: form.phone || null });
      nav('/');
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <form className="panel auth-box" onSubmit={submit}>
      <h2>Create an account</h2>
      {error && <div className="alert error">{error}</div>}
      <label>Full name<input required minLength={2} value={form.full_name} onChange={set('full_name')} /></label>
      <label>Email<input type="email" required value={form.email} onChange={set('email')} /></label>
      <label>Phone (optional)<input value={form.phone} onChange={set('phone')} /></label>
      <label>Password (8+ characters)<input type="password" required minLength={8} value={form.password} onChange={set('password')} /></label>
      <button>Register</button>
    </form>
  );
}
