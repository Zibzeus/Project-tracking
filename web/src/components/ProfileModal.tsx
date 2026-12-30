import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { ROLE_LABELS, type User } from '../types';
import { ModalDialog } from './ModalDialog';

interface ProfileModalProps {
  open: boolean;
  user: User;
  onClose: () => void;
  onUpdated: (user: User) => void;
}

export function ProfileModal({ open, user, onClose, onUpdated }: ProfileModalProps) {
  const [name, setName] = useState(user.name);
  const [whatsappPhone, setWhatsappPhone] = useState(user.whatsappPhone || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(user.name);
    setWhatsappPhone(user.whatsappPhone || '');
    setCurrentPassword('');
    setNewPassword('');
    setError(null);
    setNotice(null);
  }, [open, user]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateProfile({
        name,
        whatsappPhone,
        currentPassword: newPassword ? currentPassword : undefined,
        newPassword: newPassword || undefined,
      });
      onUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Profil & nomor WhatsApp tersimpan (terenkripsi Post-Quantum).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui profil.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalDialog open={open} title="Profil & Nomor WhatsApp Saya" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <div className="dialog-body form-stack">
          {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
          {notice ? <div className="banner banner-ok">{notice}</div> : null}

          <div className="form-grid">
            <label className="field">
              <span className="field-label">Nama Lengkap</span>
              <input className="input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Email (terenkripsi PQC)</span>
              <input className="input" value={user.email} disabled />
            </label>
          </div>

          <div className="chip-list">
            <span className="badge badge-accent">{ROLE_LABELS[user.role]}</span>
            {user.secondaryRole ? <span className="badge badge-blue">+ {ROLE_LABELS[user.secondaryRole]}</span> : null}
          </div>

          <label className="field">
            <span className="field-label">Nomor WhatsApp</span>
            <input
              className="input mono"
              value={whatsappPhone}
              onChange={(e) => setWhatsappPhone(e.target.value)}
              placeholder="Contoh: 081234567890 atau 6281234567890"
            />
            <span className="muted" style={{ fontSize: 11.5 }}>
              Terenkripsi Post-Quantum (ML-KEM-1024 + AES-256-GCM) di server lokal. Dipakai untuk menerima Daily Advisor &amp; update Request Matrix.
            </span>
          </label>

          <hr style={{ border: 'none', borderTop: '1px solid var(--border)', width: '100%', margin: '2px 0' }} />

          <div className="form-grid">
            <label className="field">
              <span className="field-label">Password Saat Ini (jika ganti)</span>
              <input className="input" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
            </label>
            <label className="field">
              <span className="field-label">Password Baru</span>
              <input className="input" type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Kosongkan jika tidak ganti" autoComplete="new-password" />
            </label>
          </div>
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose}>Tutup</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan...' : 'Simpan Profil'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
