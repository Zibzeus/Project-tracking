import { type FormEvent, useState } from 'react';
import { api, setStoredToken } from '../api';
import type { User } from '../types';

interface SetupAuthViewProps {
  needsSetup: boolean;
  onAuthenticated: (user: User) => void;
}

export function SetupAuthView({ needsSetup, onAuthenticated }: SetupAuthViewProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = needsSetup
        ? await api.setupManager({ name, email, password })
        : await api.login({ email, password });
      setStoredToken(result.token);
      onAuthenticated(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses permintaan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <div className="auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <img
            src={document.documentElement.dataset.theme === 'dark' ? '/virtus-logo-white.webp' : '/virtus-logo.webp'}
            alt="Virtus Technology Indonesia"
            style={{ height: 34, width: 'auto', objectFit: 'contain' }}
          />
          <div className="header-divider" aria-hidden="true" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>SE Hub</div>
            <div className="muted" style={{ fontSize: 11.5 }}>Project Tracker</div>
          </div>
        </div>

        <h1 className="page-title" style={{ fontSize: 20, marginBottom: 6 }}>
          {needsSetup ? 'Setup Akun Administrator' : 'Masuk ke SE Hub'}
        </h1>
        <p className="muted" style={{ margin: '0 0 18px', fontSize: 13 }}>
          {needsSetup
            ? 'Buat akun Administrator pertama. Data dan dokumen tetap tersimpan fisik di server lokal.'
            : 'Gunakan email dan password akun tim Anda.'}
        </p>

        {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

        <form className="form-stack" onSubmit={handleSubmit}>
          {needsSetup ? (
            <label className="field">
              <span className="field-label">Nama Lengkap</span>
              <input className="input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </label>
          ) : null}
          <label className="field">
            <span className="field-label">Email</span>
            <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input
              className="input"
              type="password"
              required
              minLength={needsSetup ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy} style={{ marginTop: 6 }}>
            {busy ? 'Memproses...' : needsSetup ? 'Buat Akun Administrator & Mulai' : 'Masuk'}
          </button>
        </form>
      </div>
    </main>
  );
}
