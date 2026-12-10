import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';

function AuthForm({ title, path, fields, footer }) {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState(Object.fromEntries(fields.map((f) => [f.name, ''])));
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await login(path, form);
      nav('/');
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <form className="panel auth-box" onSubmit={submit}>
      <h1>{title}</h1>
      {error && <div className="alert error">{error}</div>}
      {fields.map((f) => (
        <label key={f.name}>{f.label}
          <input type={f.type || 'text'} required minLength={f.min} value={form[f.name]}
            onChange={(e) => setForm({ ...form, [f.name]: e.target.value })} />
        </label>
      ))}
      <button>{title}</button>
      {footer}
    </form>
  );
}

export const Login = () => (
  <AuthForm title="Log in" path="/api/auth/login"
    fields={[{ name: 'username', label: 'Username' }, { name: 'password', label: 'Password', type: 'password' }]}
    footer={<>
      <p className="muted">New reporter? <Link to="/register">Create an account</Link></p>
      <p className="muted mono">dispatch / Dispatch@123 · admin / Admin@123 · reporter / Report@123</p>
    </>} />
);

export const Register = () => (
  <AuthForm title="Register as reporter" path="/api/auth/register"
    fields={[{ name: 'username', label: 'Username', min: 3 }, { name: 'full_name', label: 'Full name', min: 2 },
      { name: 'password', label: 'Password (8+ characters)', type: 'password', min: 8 }]} />
);
