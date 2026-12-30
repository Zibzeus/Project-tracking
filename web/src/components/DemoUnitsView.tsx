import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  type DemoUnit,
  type DemoUnitsResponse,
  type DemoUnitStatus,
  formatDateTime,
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
  privacyMask: boolean;
  onRefresh: () => void;
}

const STATUSES: DemoUnitStatus[] = ['ready', 'on_pov', 'booked', 'maintenance'];

function statusBadgeCls(st: DemoUnitStatus): string {
  if (st === 'ready') return 'badge badge-ok';
  if (st === 'on_pov') return 'badge badge-accent';
  if (st === 'booked') return 'badge badge-warn';
  return 'badge badge-danger';
}

export function DemoUnitsView({ user, users, products, data, privacyMask, onRefresh }: DemoUnitsViewProps) {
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createDemoUnit({ name, model, serialNumber, productId: productId || null, owner, location, notes });
      setCreateOpen(false);
      setName('');
      setModel('');
      setSerialNumber('');
      setNotes('');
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
    try {
      await api.updateDemoUnit(selected.id, {
        status: editStatus,
        customerName: editCustomer,
        picUserId: editPicId || null,
        location,
        notes,
      });
      setSelected(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui unit.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Demo Units">
      <div className="page-header">
        <div>
          <h1 className="page-title">Demo Units</h1>
          <p className="page-subtitle">Inventaris hardware &amp; appliance demo. Tersinkron otomatis saat dipakai di PoV Tracker.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setError(null); setCreateOpen(true); }}>
          <IconPlus size={15} />
          Add Demo Unit
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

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
    </section>
  );
}
