import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  COVERAGE_RISK_LABELS,
  type CoverageRisk,
  isLeaderOrAdmin,
  LOAD_LEVEL_LABELS,
  loadBadgeClass,
  maskCustomerName,
  PRODUCT_CATEGORIES,
  type ProductItem,
  STAGE_LABELS,
  type User,
} from '../types';
import { IconPlus, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface ProductHubViewProps {
  user: User;
  users: User[];
  products: ProductItem[];
  privacyMask: boolean;
  onOpenProject: (projectId: string) => void;
  onRefresh: () => void;
}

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
  privacyMask,
  onOpenProject,
  onRefresh,
}: ProductHubViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductItem | null>(null);

  const [name, setName] = useState('');
  const [vendor, setVendor] = useState('');
  const [category, setCategory] = useState('Security');
  const [description, setDescription] = useState('');
  const [specMap, setSpecMap] = useState<Record<string, 'primary' | 'secondary'>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const singleSeCount = products.filter((p) => p.coverageRisk === 'single_se' || p.coverageRisk === 'no_se').length;
  const busyRiskCount = products.filter((p) => p.coverageRisk === 'all_busy').length;

  return (
    <section aria-label="Product Hub">
      <div className="page-header">
        <div>
          <h1 className="page-title">Product Hub</h1>
          <p className="page-subtitle">
            Kelola produk/principal secara manual, lihat siapa SE spesialisnya beserta load, dan lacak setiap project kemana &amp; siapa yang handle.
          </p>
        </div>
        {isManager ? (
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <IconPlus size={15} />
            Tambah Produk
          </button>
        ) : null}
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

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
