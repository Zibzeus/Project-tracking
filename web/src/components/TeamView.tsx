import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { isAdmin, type ProductItem, ROLE_LABELS, type User, type UserRole } from '../types';
import { IconPlus } from './Icons';
import { ModalDialog } from './ModalDialog';

interface TeamViewProps {
  currentUser: User;
  users: User[];
  products: ProductItem[];
  onRefresh: () => void;
}

const ROLES: UserRole[] = ['presales', 'postsales', 'hybrid_se', 'leader_team', 'administrator'];

export function TeamView({ currentUser, users, products, onRefresh }: TeamViewProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [role, setRole] = useState<UserRole>('presales');
  const [secondaryRole, setSecondaryRole] = useState<UserRole | ''>('');
  const [maxCapacity, setMaxCapacity] = useState(5);
  const [prodMap, setProdMap] = useState<Record<string, 'primary' | 'secondary'>>({});
  const [password, setPassword] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isManager = isAdmin(currentUser);

  function toggleProd(productId: string) {
    setProdMap((prev) => {
      const next = { ...prev };
      if (next[productId]) delete next[productId];
      else next[productId] = 'primary';
      return next;
    });
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const userProducts = Object.entries(prodMap).map(([productId, proficiency]) => ({ productId, proficiency }));
      await api.createUser({
        name,
        email,
        whatsappPhone,
        role,
        secondaryRole: secondaryRole || null,
        password,
        maxLoadCapacity: maxCapacity,
        products: userProducts,
      });
      setCreateOpen(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah anggota.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdate(event: FormEvent) {
    event.preventDefault();
    if (!editUser) return;
    setBusy(true);
    setError(null);
    try {
      const userProducts = Object.entries(prodMap).map(([productId, proficiency]) => ({ productId, proficiency }));
      await api.updateUser(editUser.id, {
        name,
        whatsappPhone,
        role,
        secondaryRole: secondaryRole || null,
        maxLoadCapacity: maxCapacity,
        resetPassword: resetPassword.trim() || undefined,
        products: userProducts,
      });
      setEditUser(null);
      setResetPassword('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui anggota.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(target: User) {
    setError(null);
    try {
      await api.updateUser(target.id, { isActive: !target.isActive });
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah status akun.');
    }
  }

  function renderProductSelectors() {
    if (products.length === 0) return null;
    return (
      <div className="field">
        <span className="field-label">Produk Spesialis</span>
        <div className="list-stack">
          {products.filter((p) => p.isActive).map((pr) => {
            const selected = Boolean(prodMap[pr.id]);
            return (
              <div key={pr.id} className="list-row" style={{ padding: '6px 10px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}>
                  <input type="checkbox" checked={selected} onChange={() => toggleProd(pr.id)} />
                  <span><strong>{pr.name}</strong> {pr.vendor ? <span className="muted">· {pr.vendor}</span> : null}</span>
                </label>
                {selected ? (
                  <select
                    className="select select-inline"
                    value={prodMap[pr.id]}
                    onChange={(e) => setProdMap((prev) => ({ ...prev, [pr.id]: e.target.value as 'primary' | 'secondary' }))}
                  >
                    <option value="primary">Utama</option>
                    <option value="secondary">Backup</option>
                  </select>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <section aria-label="Tim IT">
      <div className="page-header">
        <div>
          <h1 className="page-title">Tim IT &amp; Spesialisasi</h1>
          <p className="page-subtitle">Kelola akun Presales, Post-Sales, Hybrid SE, kapasitas maksimal, dan spesialisasi produk.</p>
        </div>
        {isManager ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setError(null);
              setName('');
              setEmail('');
              setWhatsappPhone('');
              setRole('presales');
              setSecondaryRole('');
              setMaxCapacity(5);
              setProdMap({});
              setPassword('');
              setCreateOpen(true);
            }}
          >
            <IconPlus size={15} />
            Tambah Anggota
          </button>
        ) : null}
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

      <div className="table-wrapper" tabIndex={0} role="region" aria-label="Daftar anggota tim">
        <table className="data-table responsive-table">
          <thead>
            <tr>
              <th scope="col">Nama</th>
              <th scope="col">Role</th>
              <th scope="col">Produk</th>
              <th scope="col">Max Poin</th>
              <th scope="col">PIC / Sub</th>
              <th scope="col">Status</th>
              {isManager ? <th scope="col">Aksi</th> : null}
            </tr>
          </thead>
          <tbody>
            {users.map((member) => (
              <tr key={member.id}>
                <th scope="row">
                  <div>{member.name}</div>
                  <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>{member.email}</div>
                  <div style={{ marginTop: 2 }}>
                    <span className={member.hasWhatsapp ? 'badge badge-ok' : 'badge badge-neutral'} style={{ fontSize: 10, padding: '1px 6px' }}>
                      {member.hasWhatsapp ? 'WA aktif' : 'Belum ada WA'}
                    </span>
                  </div>
                </th>
                <td data-label="Role">
                  <div className="chip-list">
                    <span className={member.role === 'administrator' ? 'badge badge-danger' : member.role === 'leader_team' ? 'badge badge-accent' : 'badge badge-neutral'}>
                      {ROLE_LABELS[member.role]}
                    </span>
                    {member.secondaryRole ? (
                      <span className={member.secondaryRole === 'administrator' ? 'badge badge-danger' : member.secondaryRole === 'leader_team' ? 'badge badge-accent' : 'badge badge-blue'}>
                        + {ROLE_LABELS[member.secondaryRole]}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td data-label="Produk">
                  <div className="chip-list">
                    {(member.products || []).length === 0 ? <span className="muted">—</span> : member.products?.map((p) => (
                      <span key={p.productId} className={p.proficiency === 'primary' ? 'badge badge-blue' : 'badge badge-neutral'}>
                        {p.name}
                      </span>
                    ))}
                  </div>
                </td>
                <td data-label="Max Poin" className="num">{member.maxLoadCapacity}</td>
                <td data-label="PIC / Sub" className="num">
                  {member.picActiveCount ?? 0} / {member.subPicActiveCount ?? 0}
                </td>
                <td data-label="Status">
                  <span className={member.isActive ? 'badge badge-ok' : 'badge badge-neutral'}>
                    {member.isActive ? 'Aktif' : 'Nonaktif'}
                  </span>
                </td>
                {isManager ? (
                  <td data-label="Aksi">
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setError(null);
                          setEditUser(member);
                          setName(member.name);
                          setWhatsappPhone(member.whatsappPhone || '');
                          setRole(member.role);
                          setSecondaryRole(member.secondaryRole || '');
                          setMaxCapacity(member.maxLoadCapacity || 5);
                          const map: Record<string, 'primary' | 'secondary'> = {};
                          for (const p of member.products || []) map[p.productId] = p.proficiency;
                          setProdMap(map);
                          setResetPassword('');
                        }}
                      >
                        Edit
                      </button>
                      {member.id !== currentUser.id ? (
                        <button type="button" className="btn btn-sm" onClick={() => void handleToggleActive(member)}>
                          {member.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      ) : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ModalDialog open={createOpen} title="Tambah Anggota Tim" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate}>
          <div className="dialog-body form-stack">
            {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Nama Lengkap</span>
                <input className="input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Nomor WhatsApp (terenkripsi PQC)</span>
                <input className="input mono" value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} placeholder="081234567890" />
              </label>
              <label className="field">
                <span className="field-label">Email</span>
                <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Nomor WhatsApp (terenkripsi PQC)</span>
                <input className="input mono" value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} placeholder="081234567890" />
              </label>
              <label className="field">
                <span className="field-label">Peran Tim Utama</span>
                <select className="select" value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Peran Kedua / Privilege Khusus (opsional)</span>
                <select className="select" value={secondaryRole} onChange={(e) => setSecondaryRole(e.target.value as UserRole | '')}>
                  <option value="">Tidak ada (1 role)</option>
                  {ROLES.filter((r) => r !== role).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Max Kapasitas Beban (poin)</span>
                <input className="input num" type="number" step="0.5" min={1} max={20} value={maxCapacity} onChange={(e) => setMaxCapacity(Number(e.target.value))} />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Password Awal</span>
              <input className="input" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimal 8 karakter" autoComplete="new-password" />
            </label>
            {renderProductSelectors()}
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan...' : 'Tambah'}</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(editUser)} title={`Edit Anggota — ${editUser?.name || ''}`} onClose={() => setEditUser(null)}>
        <form onSubmit={handleUpdate}>
          <div className="dialog-body form-stack">
            {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Nama Lengkap</span>
                <input className="input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Nomor WhatsApp (terenkripsi PQC)</span>
                <input className="input mono" value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} placeholder="081234567890" />
              </label>
              <label className="field">
                <span className="field-label">Peran Tim Utama</span>
                <select className="select" value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Peran Kedua / Privilege Khusus</span>
                <select className="select" value={secondaryRole} onChange={(e) => setSecondaryRole(e.target.value as UserRole | '')}>
                  <option value="">Tidak ada (1 role)</option>
                  {ROLES.filter((r) => r !== role).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              </label>
            </div>
            <label className="field">
              <span className="field-label">Max Kapasitas Beban (poin)</span>
              <input className="input num" type="number" step="0.5" min={1} max={20} value={maxCapacity} onChange={(e) => setMaxCapacity(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Reset Password (kosongkan jika tidak diubah)</span>
              <input className="input" type="password" minLength={8} value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} placeholder="Minimal 8 karakter" autoComplete="new-password" />
            </label>
            {renderProductSelectors()}
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setEditUser(null)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan'}</button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
