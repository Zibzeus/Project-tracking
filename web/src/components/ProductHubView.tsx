import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  CONTACT_ROLE_LABELS,
  type ContactRoleType,
  COVERAGE_RISK_LABELS,
  type CoverageRisk,
  isLeaderOrAdmin,
  LOAD_LEVEL_LABELS,
  loadBadgeClass,
  maskCustomerName,
  PRODUCT_CATEGORIES,
  type ProductItem,
  STAGE_LABELS,
  type StakeholderContact,
  type User,
} from '../types';
import { IconPlus, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface ProductHubViewProps {
  user: User;
  users: User[];
  products: ProductItem[];
  contacts: StakeholderContact[];
  privacyMask: boolean;
  onOpenProject: (projectId: string) => void;
  onRefresh: () => void;
}

const CONTACT_ROLE_LIST: ContactRoleType[] = ['pm', 'principal_se', 'principal_sales'];

function riskBadgeClass(risk: CoverageRisk): string {
  if (risk === 'no_se') return 'badge badge-danger';
  if (risk === 'all_busy') return 'badge badge-warn';
  if (risk === 'single_se') return 'badge badge-warn';
  return 'badge badge-ok';
}

export function ProductHubView({
  user,
  users,
  products,
  contacts,
  privacyMask,
  onOpenProject,
  onRefresh,
}: ProductHubViewProps) {
  const [hubTab, setHubTab] = useState<'products' | 'contacts'>('products');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductItem | null>(null);

  const [name, setName] = useState('');
  const [vendor, setVendor] = useState('');
  const [category, setCategory] = useState('Security');
  const [description, setDescription] = useState('');
  const [specMap, setSpecMap] = useState<Record<string, 'primary' | 'secondary'>>({});

  // PM & Principal contacts state
  const [contactSearch, setContactSearch] = useState('');
  const [contactRoleFilter, setContactRoleFilter] = useState('');
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<StakeholderContact | null>(null);
  const [cName, setCName] = useState('');
  const [cRoleType, setCRoleType] = useState<ContactRoleType>('pm');
  const [cCompany, setCCompany] = useState('');
  const [cProductId, setCProductId] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cNotes, setCNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isManager = isLeaderOrAdmin(user);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter && p.category !== categoryFilter) return false;
      if (q && !(p.name.toLowerCase().includes(q) || p.vendor.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [products, search, categoryFilter]);

  function openCreate() {
    setEditing(null);
    setName('');
    setVendor('');
    setCategory('Security');
    setDescription('');
    setSpecMap({});
    setError(null);
    setModalOpen(true);
  }

  function openEdit(product: ProductItem) {
    setEditing(product);
    setName(product.name);
    setVendor(product.vendor);
    setCategory(product.category);
    setDescription(product.description);
    const nextMap: Record<string, 'primary' | 'secondary'> = {};
    for (const s of product.specialists) {
      nextMap[s.userId] = s.proficiency;
    }
    setSpecMap(nextMap);
    setError(null);
    setModalOpen(true);
  }

  function toggleSpecialist(userId: string) {
    setSpecMap((prev) => {
      const next = { ...prev };
      if (next[userId]) delete next[userId];
      else next[userId] = 'primary';
      return next;
    });
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const specialists = Object.entries(specMap).map(([userId, proficiency]) => ({ userId, proficiency }));
      if (editing) {
        await api.updateProduct(editing.id, { name, vendor, category, description, specialists });
      } else {
        await api.createProduct({ name, vendor, category, description, specialists });
      }
      setModalOpen(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan produk.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(product: ProductItem) {
    if (!window.confirm(`Hapus produk "${product.name}"? Project terkait tidak ikut terhapus.`)) return;
    setError(null);
    try {
      await api.deleteProduct(product.id);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus produk.');
    }
  }

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    return contacts.filter((c) => {
      if (contactRoleFilter && c.roleType !== contactRoleFilter) return false;
      if (q && !(c.name.toLowerCase().includes(q) || c.company.toLowerCase().includes(q) || (c.productName || '').toLowerCase().includes(q) || c.email.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [contacts, contactRoleFilter, contactSearch]);

  function openCreateContact() {
    setEditingContact(null);
    setCName('');
    setCRoleType('pm');
    setCCompany('');
    setCProductId('');
    setCEmail('');
    setCPhone('');
    setCNotes('');
    setError(null);
    setContactModalOpen(true);
  }

  function openEditContact(c: StakeholderContact) {
    setEditingContact(c);
    setCName(c.name);
    setCRoleType(c.roleType);
    setCCompany(c.company);
    setCProductId(c.productId || '');
    setCEmail(c.email);
    setCPhone(c.phone);
    setCNotes(c.notes || '');
    setError(null);
    setContactModalOpen(true);
  }

  async function handleSaveContact(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const payload = {
      name: cName,
      roleType: cRoleType,
      company: cCompany,
      productId: cProductId || null,
      email: cEmail,
      phone: cPhone,
      notes: cNotes,
    };
    try {
      if (editingContact) {
        await api.updateContact(editingContact.id, payload);
        setNotice('Kontak PM / Principal diperbarui.');
      } else {
        await api.createContact(payload);
        setNotice('Kontak PM / Principal ditambahkan.');
      }
      setContactModalOpen(false);
      setEditingContact(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan kontak.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteContact(c: StakeholderContact) {
    if (!window.confirm(`Hapus kontak "${c.name}"? Tautan PM/Principal pada project terkait akan dikosongkan.`)) return;
    setError(null);
    try {
      await api.deleteContact(c.id);
      setNotice('Kontak dihapus.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus kontak.');
    }
  }

  const singleSeCount = products.filter((p) => p.coverageRisk === 'single_se' || p.coverageRisk === 'no_se').length;
  const busyRiskCount = products.filter((p) => p.coverageRisk === 'all_busy').length;

  return (
    <section aria-label="Product Hub">
      <div className="page-header">
        <div>
          <h1 className="page-title">Product Hub</h1>
          <p className="page-subtitle">
            Kelola produk/principal, SE spesialis beserta load, serta daftar manual Product Manager (PM) &amp; Principal (SE / Sales).
          </p>
        </div>
        {isManager ? (
          hubTab === 'products' ? (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <IconPlus size={15} />
              Tambah Produk
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={openCreateContact}>
              <IconPlus size={15} />
              Tambah PM / Principal
            </button>
          )
        ) : null}
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="tablist" role="tablist" aria-label="Tab Product Hub">
        <button type="button" role="tab" className="tab-btn" aria-selected={hubTab === 'products'} onClick={() => setHubTab('products')}>
          Produk &amp; SE Coverage ({products.length})
        </button>
        <button type="button" role="tab" className="tab-btn" aria-selected={hubTab === 'contacts'} onClick={() => setHubTab('contacts')}>
          PM &amp; Principal ({contacts.length})
        </button>
      </div>

      {hubTab === 'products' ? (
        <>
          <div className="kpi-row">
        <div className="kpi">
          <div className="kpi-label">Total Produk</div>
          <div className="kpi-value">{products.length}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Project Tertaut</div>
          <div className="kpi-value">{products.reduce((s, p) => s + p.activeProjectCount, 0)}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Risiko Single / Tanpa SE</div>
          <div className="kpi-value" style={{ color: singleSeCount > 0 ? 'var(--amber)' : undefined }}>{singleSeCount}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Semua SE Sibuk / Overload</div>
          <div className="kpi-value" style={{ color: busyRiskCount > 0 ? 'var(--rose)' : undefined }}>{busyRiskCount}</div>
        </div>
      </div>

      <div className="toolbar">
        <input
          type="search"
          className="input"
          style={{ maxWidth: 260 }}
          placeholder="Cari nama produk atau vendor..."
          aria-label="Cari produk"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="select"
          style={{ maxWidth: 200 }}
          aria-label="Filter kategori produk"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option value="">Semua Kategori</option>
          {PRODUCT_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p style={{ margin: '0 0 12px' }}>
            Belum ada produk terdaftar. {isManager ? 'Tambahkan produk pertama untuk memetakan SE & project.' : 'Hubungi Administrator atau Leader Team untuk menambahkan master produk.'}
          </p>
          {isManager ? (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <IconPlus size={15} />
              Tambah Produk Pertama
            </button>
          ) : null}
        </div>
      ) : (
        <div className="product-grid">
          {filtered.map((product) => (
            <article key={product.id} className="card form-stack">
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">{product.name}</h2>
                  <div className="card-meta">
                    {product.vendor || 'Tanpa Vendor'} · {product.category} · {product.presalesCount} Pre · {product.postsalesCount} Post
                  </div>
                  {(product.createdByName || product.updatedByName) ? (
                    <div className="meta-stamp">
                      Dibuat: {product.createdByName || 'System'} · Diubah: {product.updatedByName || product.createdByName || 'System'}
                    </div>
                  ) : null}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={riskBadgeClass(product.coverageRisk)}>
                    {COVERAGE_RISK_LABELS[product.coverageRisk]}
                  </span>
                  {isManager ? (
                    <>
                      <button type="button" className="btn btn-sm" onClick={() => openEdit(product)}>Edit</button>
                      <button
                        type="button"
                        className="btn btn-icon btn-danger"
                        aria-label={`Hapus produk ${product.name}`}
                        onClick={() => void handleDelete(product)}
                      >
                        <IconTrash size={14} />
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              {product.description ? (
                <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>{product.description}</p>
              ) : null}

              <div>
                <div className="section-label" style={{ margin: '4px 0 6px' }}>SE Spesialis ({product.specialists.length})</div>
                {product.specialists.length === 0 ? (
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Belum ada SE ditunjuk untuk produk ini.</p>
                ) : (
                  <div className="chip-list">
                    {product.specialists.map((s) => (
                      <span key={s.userId} className="member-pill">
                        <strong>{s.name}</strong>
                        <span className="muted">({s.proficiency === 'primary' ? 'Utama' : 'Backup'})</span>
                        <span className={loadBadgeClass(s.loadLevel)} style={{ padding: '0 6px', fontSize: 10.5 }}>
                          {LOAD_LEVEL_LABELS[s.loadLevel]} {s.utilizationPct}%
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="section-label" style={{ margin: '4px 0 6px' }}>
                  Project Kemana &amp; Siapa yang Handle ({product.projects.length})
                </div>
                {product.projects.length === 0 ? (
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Belum ada project yang menggunakan produk ini.</p>
                ) : (
                  <div className="list-stack">
                    {product.projects.map((p) => (
                      <button key={p.id} type="button" className="product-project-row" onClick={() => onOpenProject(p.id)}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="truncate">
                            <strong>{maskCustomerName(p.clientName, privacyMask)}</strong>
                            {p.partnerName ? <span className="muted"> via {maskCustomerName(p.partnerName, privacyMask)}</span> : null}
                          </div>
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {p.title} · PIC/Sub: {p.members.length ? p.members.map((m) => `${m.name.split(' ')[0]} (${m.assignmentRole === 'pic' ? 'PIC' : 'Sub'})`).join(', ') : 'Unassigned'}
                          </div>
                        </div>
                        <span className={p.track === 'postsales' ? 'badge badge-ok' : 'badge badge-accent'}>
                          {p.track === 'postsales' ? 'Post' : 'Pre'} · {STAGE_LABELS[p.stage]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
        </>
      ) : (
        <>
          <div className="card" style={{ marginBottom: 12, padding: '10px 14px', fontSize: 12.5, borderLeft: '3px solid var(--border-strong, var(--accent))' }}>
            <strong>Direktori kontak saja</strong> · PM &amp; Principal di-exclude penuh dari seluruh notifikasi WhatsApp otomatis (Daily Advisor, Monday Take Notes, Request Matrix, &amp; Approval).
          </div>
          <div className="toolbar">
            <input
              type="search"
              className="input"
              style={{ maxWidth: 260 }}
              placeholder="Cari nama, vendor, produk, email..."
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
            />
            <button type="button" className="pill-btn" aria-pressed={contactRoleFilter === ''} onClick={() => setContactRoleFilter('')}>Semua</button>
            {CONTACT_ROLE_LIST.map((r) => (
              <button key={r} type="button" className="pill-btn" aria-pressed={contactRoleFilter === r} onClick={() => setContactRoleFilter(r)}>
                {CONTACT_ROLE_LABELS[r]}
              </button>
            ))}
          </div>

          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Daftar PM dan Principal">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th scope="col">Nama</th>
                  <th scope="col">Peran</th>
                  <th scope="col">Perusahaan / Produk</th>
                  <th scope="col">Kontak (PQC)</th>
                  <th scope="col">Catatan</th>
                  {isManager ? <th scope="col">Aksi</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredContacts.length === 0 ? (
                  <tr>
                    <td colSpan={isManager ? 6 : 5} className="muted">
                      Belum ada daftar PM / Principal. {isManager ? 'Klik Tambah PM / Principal untuk mengisi manual.' : 'Hubungi Leader Team untuk menambahkan.'}
                    </td>
                  </tr>
                ) : filteredContacts.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      <div>{c.name}</div>
                      {(c.createdByName || c.updatedByName) ? (
                        <div className="meta-stamp" style={{ fontWeight: 400 }}>
                          Dibuat: {c.createdByName || '—'} · Diubah: {c.updatedByName || c.createdByName || '—'}
                        </div>
                      ) : null}
                    </th>
                    <td data-label="Peran">
                      <span className={c.roleType === 'pm' ? 'badge badge-accent' : c.roleType === 'principal_se' ? 'badge badge-blue' : 'badge badge-ok'}>
                        {CONTACT_ROLE_LABELS[c.roleType]}
                      </span>
                    </td>
                    <td data-label="Perusahaan / Produk">
                      <div>{c.company || '—'}</div>
                      {c.productName ? <div className="muted" style={{ fontSize: 11.5 }}>{c.productName}</div> : null}
                    </td>
                    <td data-label="Kontak">
                      {c.email ? <div style={{ fontSize: 12 }}>{c.email}</div> : null}
                      {c.phone ? <div className="mono muted" style={{ fontSize: 11.5 }}>{c.phone}</div> : null}
                      {!c.email && !c.phone ? <span className="muted">—</span> : null}
                    </td>
                    <td data-label="Catatan" style={{ maxWidth: 220 }}>{c.notes || <span className="muted">—</span>}</td>
                    {isManager ? (
                      <td data-label="Aksi">
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm" onClick={() => openEditContact(c)}>Edit</button>
                          <button type="button" className="btn btn-icon btn-danger" aria-label={`Hapus ${c.name}`} onClick={() => void handleDeleteContact(c)}>
                            <IconTrash size={14} />
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <ModalDialog
        open={contactModalOpen}
        title={editingContact ? `Edit Kontak — ${editingContact.name}` : 'Tambah PM / Principal'}
        onClose={() => { setContactModalOpen(false); setEditingContact(null); }}
      >
        <form onSubmit={handleSaveContact}>
          <div className="dialog-body form-stack">
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Nama Lengkap</span>
                <input className="input" required minLength={2} value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Contoh: Budi Santoso" />
              </label>
              <label className="field">
                <span className="field-label">Peran</span>
                <select className="select" value={cRoleType} onChange={(e) => setCRoleType(e.target.value as ContactRoleType)}>
                  {CONTACT_ROLE_LIST.map((r) => <option key={r} value={r}>{CONTACT_ROLE_LABELS[r]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Produk Terkait</span>
                <select className="select" value={cProductId} onChange={(e) => setCProductId(e.target.value)}>
                  <option value="">Lintas produk / umum</option>
                  {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Perusahaan / Vendor</span>
                <input className="input" value={cCompany} onChange={(e) => setCCompany(e.target.value)} placeholder="Mis. Virtus / ExtraHop / CrowdStrike" />
              </label>
              <label className="field">
                <span className="field-label">Email (opsional, terenkripsi PQC)</span>
                <input className="input" type="email" value={cEmail} onChange={(e) => setCEmail(e.target.value)} placeholder="nama@perusahaan.com" />
              </label>
              <label className="field">
                <span className="field-label">No. HP / Kontak (opsional, PQC — tidak dikirimi WA otomatis)</span>
                <input className="input mono" value={cPhone} onChange={(e) => setCPhone(e.target.value)} placeholder="0812..." />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Catatan</span>
              <textarea className="textarea" rows={2} value={cNotes} onChange={(e) => setCNotes(e.target.value)} placeholder="Catatan coverage wilayah, produk, atau koordinasi..." />
            </label>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => { setContactModalOpen(false); setEditingContact(null); }}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={modalOpen}
        title={editing ? `Edit Produk — ${editing.name}` : 'Tambah Produk Baru'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave}>
          <div className="dialog-body form-stack">
            {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Nama Produk / Solusi</span>
                <input className="input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Fortigate / Vectra NDR" />
              </label>
              <label className="field">
                <span className="field-label">Vendor / Principal</span>
                <input className="input" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Contoh: Fortinet / Vectra AI" />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Kategori</span>
              <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Deskripsi / Catatan</span>
              <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Cakupan solusi atau catatan spesialisasi tim..." />
            </label>
            <div className="field">
              <span className="field-label">Assign SE Spesialis untuk Produk Ini</span>
              <div className="list-stack">
                {users.filter((u) => u.isActive).map((member) => {
                  const selected = Boolean(specMap[member.id]);
                  return (
                    <div key={member.id} className="list-row" style={{ padding: '7px 10px' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleSpecialist(member.id)}
                        />
                        <span><strong>{member.name}</strong> <span className="muted" style={{ fontSize: 12 }}>({member.email})</span></span>
                      </label>
                      {selected ? (
                        <select
                          className="select select-inline"
                          value={specMap[member.id]}
                          onChange={(e) => setSpecMap((prev) => ({ ...prev, [member.id]: e.target.value as 'primary' | 'secondary' }))}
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
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Menyimpan...' : 'Simpan Produk'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
