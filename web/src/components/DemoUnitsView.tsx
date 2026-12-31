import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  ACCESSORY_CATEGORY_LABELS,
  type AccessoriesResponse,
  type AccessoryCategory,
  type DemoUnit,
  type DemoUnitsResponse,
  type DemoUnitStatus,
  formatDateTime,
  type InventoryAccessory,
  isLeaderOrAdmin,
  maskCustomerName,
  type ProductItem,
  UNIT_STATUS_LABELS,
  type User,
} from '../types';
import { IconPlus, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface DemoUnitsViewProps {
  user: User;
  users: User[];
  products: ProductItem[];
  data: DemoUnitsResponse | null;
  accessoriesData: AccessoriesResponse | null;
  privacyMask: boolean;
  onRefresh: () => void;
}

const STATUSES: DemoUnitStatus[] = ['ready', 'on_pov', 'booked', 'maintenance'];
const ACC_CATEGORIES: AccessoryCategory[] = [
  'sfp',
  'fiber_cable',
  'copper_cable',
  'tap_splitter',
  'power_adapter',
  'console_cable',
  'other',
];

function statusBadgeCls(st: DemoUnitStatus): string {
  if (st === 'ready') return 'badge badge-ok';
  if (st === 'on_pov') return 'badge badge-accent';
  if (st === 'booked') return 'badge badge-warn';
  return 'badge badge-danger';
}

function stockBadgeCls(available: number, total: number): string {
  if (total === 0 || available === 0) return 'badge badge-danger';
  if (available < total) return 'badge badge-warn';
  return 'badge badge-ok';
}

export function DemoUnitsView({
  user,
  users,
  products,
  data,
  accessoriesData,
  privacyMask,
  onRefresh,
}: DemoUnitsViewProps) {
  const [activeTab, setActiveTab] = useState<'units' | 'accessories'>('units');

  // Demo unit state
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<DemoUnit | null>(null);
  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [productId, setProductId] = useState('');
  const [owner, setOwner] = useState('Virtus Pool');
  const [location, setLocation] = useState('Office Jakarta');
  const [notes, setNotes] = useState('');
  const [editStatus, setEditStatus] = useState<DemoUnitStatus>('ready');
  const [editCustomer, setEditCustomer] = useState('');
  const [editPicId, setEditPicId] = useState('');

  // Accessories state
  const [accCatFilter, setAccCatFilter] = useState('');
  const [accSearch, setAccSearch] = useState('');
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<InventoryAccessory | null>(null);
  const [accName, setAccName] = useState('');
  const [accCategory, setAccCategory] = useState<AccessoryCategory>('sfp');
  const [accSpec, setAccSpec] = useState('');
  const [accSerial, setAccSerial] = useState('');
  const [accTotalQty, setAccTotalQty] = useState('1');
  const [accLocation, setAccLocation] = useState('Office Jakarta');
  const [accNotes, setAccNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.units || []).filter((u) => {
      if (statusFilter && u.status !== statusFilter) return false;
      if (q && !(u.name.toLowerCase().includes(q) || u.serialNumber.toLowerCase().includes(q) || u.customerName.toLowerCase().includes(q) || u.location.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [data, statusFilter, search]);

  const filteredAccessories = useMemo(() => {
    const q = accSearch.trim().toLowerCase();
    return (accessoriesData?.accessories || []).filter((a) => {
      if (accCatFilter && a.category !== accCatFilter) return false;
      if (q && !(a.name.toLowerCase().includes(q) || a.spec.toLowerCase().includes(q) || a.serialOrAsset.toLowerCase().includes(q) || a.location.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [accessoriesData, accCatFilter, accSearch]);

  function openCreateAccessory() {
    setEditingAcc(null);
    setAccName('');
    setAccCategory('sfp');
    setAccSpec('');
    setAccSerial('');
    setAccTotalQty('1');
    setAccLocation('Office Jakarta');
    setAccNotes('');
    setError(null);
    setAccModalOpen(true);
  }

  function openEditAccessory(a: InventoryAccessory) {
    setEditingAcc(a);
    setAccName(a.name);
    setAccCategory(a.category);
    setAccSpec(a.spec);
    setAccSerial(a.serialOrAsset);
    setAccTotalQty(String(a.totalQty));
    setAccLocation(a.location);
    setAccNotes(a.notes);
    setError(null);
    setAccModalOpen(true);
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.createDemoUnit({ name, model, serialNumber, productId: productId || null, owner, location, notes });
      setCreateOpen(false);
      setName('');
      setModel('');
      setSerialNumber('');
      setNotes('');
      setNotice('Demo unit ditambahkan.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah unit.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdate(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateDemoUnit(selected.id, {
        status: editStatus,
        customerName: editCustomer,
        picUserId: editPicId || null,
        location,
        notes,
      });
      setSelected(null);
      setNotice('Demo unit diperbarui.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui unit.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAccessory(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const payload = {
      name: accName,
      category: accCategory,
      spec: accSpec,
      serialOrAsset: accSerial,
      totalQty: Number.parseInt(accTotalQty, 10),
      location: accLocation,
      notes: accNotes,
    };
    try {
      if (editingAcc) {
        await api.updateAccessory(editingAcc.id, payload);
        setNotice('Aksesoris diperbarui.');
      } else {
        await api.createAccessory(payload);
        setNotice('Aksesoris ditambahkan ke inventaris.');
      }
      setAccModalOpen(false);
      setEditingAcc(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan aksesoris.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccessory(acc: InventoryAccessory) {
    if (!window.confirm(`Hapus "${acc.name}" dari inventaris aksesoris?`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.deleteAccessory(acc.id);
      setAccModalOpen(false);
      setEditingAcc(null);
      setNotice('Aksesoris dihapus.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus aksesoris.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Demo Units dan Inventaris">
      <div className="page-header">
        <div>
          <h1 className="page-title">Demo Units &amp; Inventaris</h1>
          <p className="page-subtitle">
            Pool hardware demo serta aksesoris (SFP, kabel fiber, TAP, console). Tersinkron otomatis saat dipakai di PoV Tracker.
          </p>
        </div>
        {activeTab === 'units' ? (
          <button type="button" className="btn btn-primary" onClick={() => { setError(null); setCreateOpen(true); }}>
            <IconPlus size={15} />
            Add Demo Unit
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={openCreateAccessory}>
            <IconPlus size={15} />
            Tambah Aksesoris
          </button>
        )}
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="tablist" role="tablist" aria-label="Kategori Inventaris">
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={activeTab === 'units'}
          onClick={() => { setActiveTab('units'); setError(null); setNotice(null); }}
        >
          Demo Units ({data?.summary.total ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={activeTab === 'accessories'}
          onClick={() => { setActiveTab('accessories'); setError(null); setNotice(null); }}
        >
          Aksesoris &amp; Kabel ({accessoriesData?.summary.totalTypes ?? 0})
        </button>
      </div>

      {activeTab === 'units' ? (
        <>
          <div className="kpi-row">
            <div className="kpi"><div className="kpi-label">Ready</div><div className="kpi-value" style={{ color: 'var(--emerald)' }}>{data?.summary.ready ?? 0}</div></div>
            <div className="kpi"><div className="kpi-label">On PoV</div><div className="kpi-value" style={{ color: 'var(--accent-text)' }}>{data?.summary.onPov ?? 0}</div></div>
            <div className="kpi"><div className="kpi-label">Booked</div><div className="kpi-value" style={{ color: 'var(--amber)' }}>{data?.summary.booked ?? 0}</div></div>
            <div className="kpi"><div className="kpi-label">Utilisation</div><div className="kpi-value">{data?.summary.utilizationPct ?? 0}%</div></div>
          </div>

          <div className="toolbar">
            <input className="input" style={{ maxWidth: 260 }} type="search" placeholder="Cari model, S/N, customer, lokasi..." value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="button" className="pill-btn" aria-pressed={statusFilter === ''} onClick={() => setStatusFilter('')}>Semua</button>
            {STATUSES.map((st) => (
              <button key={st} type="button" className="pill-btn" aria-pressed={statusFilter === st} onClick={() => setStatusFilter(st)}>
                {UNIT_STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel inventaris demo unit">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th scope="col">Product &amp; S/N</th>
                  <th scope="col">Owner</th>
                  <th scope="col">Status</th>
                  <th scope="col">Customer / PoV</th>
                  <th scope="col">PIC</th>
                  <th scope="col">Location</th>
                  <th scope="col">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={7} className="muted">Belum ada demo unit terdaftar.</td></tr>
                ) : filtered.map((u) => (
                  <tr key={u.id}>
                    <th scope="row">
                      <div>{u.name} {u.productName ? <span className="badge badge-blue">{u.productName}</span> : null}</div>
                      <div className="mono muted" style={{ fontSize: 11.5, fontWeight: 400 }}>{u.serialNumber} {u.model ? `· ${u.model}` : ''}</div>
                      {(u.createdByName || u.updatedByName) ? (
                        <div className="meta-stamp" style={{ fontWeight: 400 }}>
                          Dibuat: {u.createdByName || '—'} · Diubah: {u.updatedByName || u.createdByName || '—'}
                        </div>
                      ) : null}
                    </th>
                    <td data-label="Owner">{u.owner}</td>
                    <td data-label="Status">
                      <select
                        className="select select-inline"
                        value={u.status}
                        onChange={(e) => void api.updateDemoUnit(u.id, { status: e.target.value }).then(onRefresh)}
                      >
                        {STATUSES.map((st) => <option key={st} value={st}>{UNIT_STATUS_LABELS[st]}</option>)}
                      </select>
                    </td>
                    <td data-label="Customer">{u.customerName ? maskCustomerName(u.customerName, privacyMask) : '—'}</td>
                    <td data-label="PIC">{u.picName || '—'}</td>
                    <td data-label="Location">{u.location || '—'}</td>
                    <td data-label="Aksi">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setSelected(u);
                          setEditStatus(u.status);
                          setEditCustomer(u.customerName);
                          setEditPicId(u.picUserId || '');
                          setLocation(u.location);
                          setNotes(u.notes);
                          setError(null);
                        }}
                      >
                        Edit / Log
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="kpi-row">
            <div className="kpi"><div className="kpi-label">Jenis Aksesoris</div><div className="kpi-value">{accessoriesData?.summary.totalTypes ?? 0}</div></div>
            <div className="kpi"><div className="kpi-label">Total Stok</div><div className="kpi-value">{accessoriesData?.summary.totalQty ?? 0}</div></div>
            <div className="kpi"><div className="kpi-label">Dipinjam di PoV</div><div className="kpi-value" style={{ color: 'var(--amber)' }}>{accessoriesData?.summary.loanedQty ?? 0}</div></div>
            <div className="kpi"><div className="kpi-label">Tersedia</div><div className="kpi-value" style={{ color: 'var(--emerald)' }}>{accessoriesData?.summary.availableQty ?? 0}</div></div>
          </div>

          <div className="toolbar">
            <input className="input" style={{ maxWidth: 260 }} type="search" placeholder="Cari SFP, kabel, spek, asset tag..." value={accSearch} onChange={(e) => setAccSearch(e.target.value)} />
            <button type="button" className="pill-btn" aria-pressed={accCatFilter === ''} onClick={() => setAccCatFilter('')}>Semua</button>
            {ACC_CATEGORIES.map((cat) => (
              <button key={cat} type="button" className="pill-btn" aria-pressed={accCatFilter === cat} onClick={() => setAccCatFilter(cat)}>
                {ACCESSORY_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel inventaris aksesoris dan kabel">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th scope="col">Item &amp; Spesifikasi</th>
                  <th scope="col">Kategori</th>
                  <th scope="col">Stok (Tersedia / Total)</th>
                  <th scope="col">Dipinjam di PoV</th>
                  <th scope="col">Lokasi</th>
                  <th scope="col">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filteredAccessories.length === 0 ? (
                  <tr><td colSpan={6} className="muted">Belum ada aksesoris terdaftar. Klik Tambah Aksesoris untuk mencatat SFP, kabel fiber, TAP, dll.</td></tr>
                ) : filteredAccessories.map((a) => (
                  <tr key={a.id}>
                    <th scope="row">
                      <div>{a.name}</div>
                      <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>
                        {a.spec || '—'}{a.serialOrAsset ? <span className="mono"> · {a.serialOrAsset}</span> : null}
                      </div>
                      {(a.createdByName || a.updatedByName) ? (
                        <div className="meta-stamp" style={{ fontWeight: 400 }}>
                          Dibuat: {a.createdByName || '—'} · Diubah: {a.updatedByName || a.createdByName || '—'}
                        </div>
                      ) : null}
                    </th>
                    <td data-label="Kategori"><span className="badge badge-neutral">{ACCESSORY_CATEGORY_LABELS[a.category]}</span></td>
                    <td data-label="Stok" className="num">
                      <span className={stockBadgeCls(a.availableQty, a.totalQty)}>
                        {a.availableQty} / {a.totalQty} ready
                      </span>
                      {a.loanedQty > 0 ? (
                        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{a.loanedQty} sedang dipakai</div>
                      ) : null}
                    </td>
                    <td data-label="Dipinjam di PoV">
                      {a.activeLoans.length === 0 ? (
                        <span className="muted">—</span>
                      ) : (
                        <div className="chip-list">
                          {a.activeLoans.map((l) => (
                            <span key={l.linkId} className="badge badge-blue">
                              {l.povCode} · {maskCustomerName(l.customerName, privacyMask)} ({l.qty}×)
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td data-label="Lokasi">{a.location || '—'}</td>
                    <td data-label="Aksi">
                      <button type="button" className="btn btn-sm" onClick={() => openEditAccessory(a)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <ModalDialog open={createOpen} title="Tambah Demo Unit" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate}>
          <div className="dialog-body form-stack">
            <div className="form-grid">
              <label className="field"><span className="field-label">Nama Unit</span><input className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: EDA 1200v Demo #1" /></label>
              <label className="field"><span className="field-label">Model</span><input className="input" value={model} onChange={(e) => setModel(e.target.value)} /></label>
              <label className="field"><span className="field-label">Serial Number</span><input className="input mono" required value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} /></label>
              <label className="field">
                <span className="field-label">Produk</span>
                <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">Umum</option>
                  {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
              <label className="field"><span className="field-label">Owner Pool</span><input className="input" value={owner} onChange={(e) => setOwner(e.target.value)} /></label>
              <label className="field"><span className="field-label">Lokasi</span><input className="input" value={location} onChange={(e) => setLocation(e.target.value)} /></label>
            </div>
            <label className="field"><span className="field-label">Catatan</span><textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan Unit</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(selected)} title={selected ? `${selected.name} (${selected.serialNumber})` : 'Unit'} onClose={() => setSelected(null)}>
        {selected ? (
          <form onSubmit={handleUpdate}>
            <div className="dialog-body form-stack">
              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Status</span>
                  <select className="select" value={editStatus} onChange={(e) => setEditStatus(e.target.value as DemoUnitStatus)}>
                    {STATUSES.map((st) => <option key={st} value={st}>{UNIT_STATUS_LABELS[st]}</option>)}
                  </select>
                </label>
                <label className="field"><span className="field-label">Customer / PoV</span><input className="input" value={editCustomer} onChange={(e) => setEditCustomer(e.target.value)} /></label>
                <label className="field">
                  <span className="field-label">PIC</span>
                  <select className="select" value={editPicId} onChange={(e) => setEditPicId(e.target.value)}>
                    <option value="">—</option>
                    {users.filter((u) => u.isActive).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </label>
                <label className="field"><span className="field-label">Lokasi</span><input className="input" value={location} onChange={(e) => setLocation(e.target.value)} /></label>
              </div>
              <label className="field"><span className="field-label">Catatan</span><textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
              <div>
                <div className="section-label">History Audit Log</div>
                <div className="list-stack">
                  {selected.history.map((h) => (
                    <div key={h.id} className="list-row" style={{ padding: '7px 10px' }}>
                      <div>
                        <span className={statusBadgeCls(h.statusSnapshot)}>{UNIT_STATUS_LABELS[h.statusSnapshot]}</span>{' '}
                        <span style={{ fontSize: 12 }}>{h.notes}</span>
                      </div>
                      <span className="muted" style={{ fontSize: 11 }}>{h.actorName} · {formatDateTime(h.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="dialog-footer" style={{ justifyContent: 'space-between' }}>
              {isLeaderOrAdmin(user) ? (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => {
                  if (!window.confirm('Hapus unit ini?')) return;
                  void api.deleteDemoUnit(selected.id).then(() => { setSelected(null); onRefresh(); });
                }}>
                  <IconTrash size={14} /> Hapus
                </button>
              ) : <span />}
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn" onClick={() => setSelected(null)}>Tutup</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>Simpan</button>
              </div>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      <ModalDialog open={accModalOpen} title={editingAcc ? `Edit Aksesoris — ${editingAcc.name}` : 'Tambah Aksesoris & Kabel'} onClose={() => { setAccModalOpen(false); setEditingAcc(null); }}>
        <form onSubmit={handleSaveAccessory}>
          <div className="dialog-body form-stack">
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Nama Aksesoris</span>
                <input className="input" required minLength={2} value={accName} onChange={(e) => setAccName(e.target.value)} placeholder="Contoh: SFP+ 10G SR Multimode" />
              </label>
              <label className="field">
                <span className="field-label">Kategori</span>
                <select className="select" value={accCategory} onChange={(e) => setAccCategory(e.target.value as AccessoryCategory)}>
                  {ACC_CATEGORIES.map((cat) => <option key={cat} value={cat}>{ACCESSORY_CATEGORY_LABELS[cat]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Spesifikasi</span>
                <input className="input" value={accSpec} onChange={(e) => setAccSpec(e.target.value)} placeholder="Mis. 850nm LC, OM4 5m, 10G" />
              </label>
              <label className="field">
                <span className="field-label">Serial / Asset Tag (opsional)</span>
                <input className="input mono" value={accSerial} onChange={(e) => setAccSerial(e.target.value)} placeholder="Opsional" />
              </label>
              <label className="field">
                <span className="field-label">Total Stok (Qty)</span>
                <input className="input num" type="number" min={editingAcc ? editingAcc.loanedQty : 0} required value={accTotalQty} onChange={(e) => setAccTotalQty(e.target.value)} />
                {editingAcc && editingAcc.loanedQty > 0 ? (
                  <span className="muted" style={{ fontSize: 11 }}>Minimal {editingAcc.loanedQty} (sedang dipinjam di PoV aktif).</span>
                ) : null}
              </label>
              <label className="field">
                <span className="field-label">Lokasi Penyimpanan</span>
                <input className="input" value={accLocation} onChange={(e) => setAccLocation(e.target.value)} placeholder="Office Jakarta" />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Catatan</span>
              <textarea className="textarea" value={accNotes} onChange={(e) => setAccNotes(e.target.value)} placeholder="Catatan kondisi, kompatibilitas sensor, dll." />
            </label>
          </div>
          <div className="dialog-footer" style={{ justifyContent: 'space-between' }}>
            {editingAcc && isLeaderOrAdmin(user) ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busy || editingAcc.loanedQty > 0}
                title={editingAcc.loanedQty > 0 ? 'Tidak bisa dihapus karena masih dipinjam PoV aktif' : undefined}
                onClick={() => void handleDeleteAccessory(editingAcc)}
              >
                <IconTrash size={14} /> Hapus
              </button>
            ) : <span />}
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn" onClick={() => { setAccModalOpen(false); setEditingAcc(null); }}>Batal</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Simpan</button>
            </div>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
