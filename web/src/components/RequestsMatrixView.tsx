import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  type BackupApprovalItem,
  computeQuadrantClient,
  formatDateTimeWib,
  formatShortDate,
  isAdmin,
  isLeaderOrAdmin,
  MATRIX_QUADRANT_META,
  type MatrixLevel,
  type MatrixQuadrant,
  type ProductItem,
  type Project,
  REQUEST_CATEGORY_LABELS,
  REQUEST_STATUS_LABELS,
  type RequestCategory,
  type RequestStatus,
  type RequestsResponse,
  type TeamRequestItem,
  type User,
} from '../types';
import { IconPlus, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface RequestsMatrixViewProps {
  user: User;
  users: User[];
  projects: Project[];
  products: ProductItem[];
  requestsData: RequestsResponse | null;
  backupApprovals: BackupApprovalItem[];
  onRefresh: () => void;
  onOpenProject: (projectId: string) => void;
}

const CATEGORIES: RequestCategory[] = [
  'resource_backup',
  'escalation',
  'technical_review',
  'approval_budget',
  'tooling_access',
  'lainnya',
];

const STATUSES: RequestStatus[] = ['open', 'in_progress', 'delegated', 'done', 'deferred', 'declined'];
const QUADRANTS: MatrixQuadrant[] = ['Q1', 'Q2', 'Q3', 'Q4'];

export function RequestsMatrixView({
  user,
  users,
  projects,
  products,
  requestsData,
  backupApprovals,
  onRefresh,
  onOpenProject,
}: RequestsMatrixViewProps) {
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'closed' | 'all'>('active');
  const [viewMode, setViewMode] = useState<'matrix' | 'table'>('matrix');
  const [search, setSearch] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<RequestCategory>('resource_backup');
  const [urgency, setUrgency] = useState<MatrixLevel>('high');
  const [impact, setImpact] = useState<MatrixLevel>('high');
  const [projectId, setProjectId] = useState('');
  const [productId, setProductId] = useState('');
  const [dueDate, setDueDate] = useState('');

  const [selected, setSelected] = useState<TeamRequestItem | null>(null);
  const [editUrgency, setEditUrgency] = useState<MatrixLevel>('high');
  const [editImpact, setEditImpact] = useState<MatrixLevel>('high');
  const [editStatus, setEditStatus] = useState<RequestStatus>('open');
  const [editAssignedTo, setEditAssignedTo] = useState('');
  const [editResponse, setEditResponse] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isLead = isLeaderOrAdmin(user);
  const previewQuadrant = computeQuadrantClient(urgency, impact);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (requestsData?.requests || []).filter((r) => {
      if (scope === 'mine' && r.requesterId !== user.id && r.assignedTo !== user.id) return false;
      const isActive = ['open', 'in_progress', 'delegated'].includes(r.status);
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'closed' && isActive) return false;
      if (q && !(r.title.toLowerCase().includes(q) || r.code.toLowerCase().includes(q) || r.requesterName.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [requestsData, scope, statusFilter, search, user.id]);

  function openTriage(item: TeamRequestItem) {
    setSelected(item);
    setEditUrgency(item.urgency);
    setEditImpact(item.impact);
    setEditStatus(item.status);
    setEditAssignedTo(item.assignedTo || '');
    setEditResponse(item.leaderResponse || '');
    setError(null);
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.createRequest({
        title,
        description,
        category,
        urgency,
        impact,
        projectId: projectId || null,
        productId: productId || null,
        dueDate: dueDate || null,
      });
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setCategory('resource_backup');
      setUrgency('high');
      setImpact('high');
      setProjectId('');
      setProductId('');
      setDueDate('');
      setNotice('Request berhasil diajukan ke Leader Team & masuk ke Priority Matrix.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim request.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveTriage(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = isLead
        ? {
            urgency: editUrgency,
            impact: editImpact,
            status: editStatus,
            assignedTo: editAssignedTo || null,
            leaderResponse: editResponse,
          }
        : {
            urgency: editUrgency,
            impact: editImpact,
          };
      await api.updateRequest(selected.id, payload);
      setSelected(null);
      setNotice('Keputusan & prioritas request tersimpan.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan triage.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(item: TeamRequestItem) {
    if (!window.confirm(`Hapus request "${item.title}"?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteRequest(item.id);
      setSelected(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus request.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApprovalDecision(item: BackupApprovalItem, decision: 'approve' | 'reject') {
    const key = `${item.kind}-${item.entityId}-${item.userId}`;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const note = (approvalNotes[key] || '').trim();
      if (item.kind === 'project') {
        await api.approveProjectMember(item.entityId, item.userId, decision, note);
      } else {
        await api.approvePovBackup(item.entityId, item.userId, decision, note);
      }
      setApprovalNotes((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setNotice(
        decision === 'approve'
          ? `${item.userName} disetujui sebagai ${item.kind === 'pov' ? 'Backup PIC' : 'Sub-PIC'} tambahan pada ${item.entityCode}.`
          : `Pengajuan ${item.userName} pada ${item.entityCode} ditolak.`
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses keputusan approval.');
    } finally {
      setBusy(false);
    }
  }

  const summary = requestsData?.summary;

  return (
    <section aria-label="Request & Priority Matrix">
      <div className="page-header">
        <div>
          <h1 className="page-title">Request &amp; Priority Matrix</h1>
          <p className="page-subtitle">
            Member dapat mengajukan kebutuhan ke Leader Team. Matrix 2×2 memisahkan mana yang wajib dikerjakan sekarang, dijadwalkan, didelegasikan, atau ditunda.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setError(null); setCreateOpen(true); }}>
          <IconPlus size={15} />
          Ajukan Request ke Leader
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      {backupApprovals.length > 0 ? (
        <div className="card form-stack" style={{ marginBottom: 14, borderLeft: '3px solid var(--amber)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <strong>Approval Backup / Sub-PIC Tambahan ({backupApprovals.length})</strong>
            <span className="badge badge-warn">Menunggu Keputusan Leader</span>
          </div>
          <div className="list-stack">
            {backupApprovals.map((ap) => {
              const key = `${ap.kind}-${ap.entityId}-${ap.userId}`;
              return (
                <div key={key} className="list-row" style={{ flexWrap: 'wrap', gap: 8, padding: '9px 12px' }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <span className="badge badge-blue">{ap.kind === 'pov' ? 'PoV Backup PIC' : 'Project Sub-PIC'}</span>
                      <span className="mono" style={{ fontSize: 12 }}>{ap.entityCode}</span>
                      <strong>{ap.userName}</strong>
                    </div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      {ap.customerName} — {ap.entityLabel} · Diajukan oleh {ap.requestedByName || 'Member'} · {formatDateTimeWib(ap.createdAt)}
                      {ap.reason ? <> · Alasan: <em>"{ap.reason}"</em></> : null}
                    </div>
                  </div>
                  {isLead ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <input
                        className="input"
                        style={{ width: 170 }}
                        placeholder="Catatan Leader (opsional)"
                        value={approvalNotes[key] || ''}
                        onChange={(e) => setApprovalNotes((prev) => ({ ...prev, [key]: e.target.value }))}
                      />
                      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleApprovalDecision(ap, 'approve')}>
                        Setujui
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void handleApprovalDecision(ap, 'reject')}>
                        Tolak
                      </button>
                    </div>
                  ) : (
                    <span className="badge badge-warn">Menunggu Approval</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="kpi-row">
        <div className="kpi">
          <div className="kpi-label">Q1 · Kerjakan Sekarang</div>
          <div className="kpi-value" style={{ color: (summary?.q1Open ?? 0) > 0 ? 'var(--rose)' : undefined }}>
            {summary?.q1Open ?? 0}
          </div>
          <div className="kpi-sub">High Impact · High Urgency</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Q2 · Jadwalkan</div>
          <div className="kpi-value" style={{ color: 'var(--accent-text)' }}>{summary?.q2Open ?? 0}</div>
          <div className="kpi-sub">High Impact · Low Urgency</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Q3 · Delegasikan</div>
          <div className="kpi-value" style={{ color: 'var(--amber)' }}>{summary?.q3Open ?? 0}</div>
          <div className="kpi-sub">Low Impact · High Urgency</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Q4 · Tunda / Tidak Perlu</div>
          <div className="kpi-value">{summary?.q4Open ?? 0}</div>
          <div className="kpi-sub">Low Impact · Low Urgency</div>
        </div>
      </div>

      <div className="toolbar">
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="pill-btn" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
            Semua Request
          </button>
          <button type="button" className="pill-btn" aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>
            Request Saya / Tugas Saya
          </button>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="pill-btn" aria-pressed={statusFilter === 'active'} onClick={() => setStatusFilter('active')}>
            Aktif
          </button>
          <button type="button" className="pill-btn" aria-pressed={statusFilter === 'closed'} onClick={() => setStatusFilter('closed')}>
            Selesai / Ditunda
          </button>
          <button type="button" className="pill-btn" aria-pressed={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>
            Semua
          </button>
        </div>
        <input
          type="search"
          className="input"
          style={{ maxWidth: 230 }}
          placeholder="Cari kode, judul, pengaju..."
          aria-label="Cari request"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 4 }}>
          <button type="button" className={viewMode === 'matrix' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('matrix')}>
            Matrix 2×2
          </button>
          <button type="button" className={viewMode === 'table' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('table')}>
            Tabel
          </button>
        </div>
      </div>

      {viewMode === 'matrix' ? (
        <div className="matrix-grid" aria-label="Matrix prioritas 2x2">
          {QUADRANTS.map((q) => {
            const meta = MATRIX_QUADRANT_META[q];
            const items = filtered.filter((r) => r.quadrant === q);
            return (
              <section key={q} className={`matrix-quadrant matrix-${q.toLowerCase()}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div>
                    <h2 className="card-title" style={{ fontSize: 14.5 }}>{meta.title}</h2>
                    <div className="card-meta">{meta.subtitle} — {meta.action}</div>
                  </div>
                  <span className={meta.cls}>{items.length}</span>
                </div>
                {items.length === 0 ? (
                  <p className="muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>Tidak ada request di kuadran ini.</p>
                ) : (
                  <div className="list-stack">
                    {items.map((item) => (
                      <button key={item.id} type="button" className="matrix-card" onClick={() => openTriage(item)}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%' }}>
                          <strong style={{ fontSize: 13 }}>{item.title}</strong>
                          <span className="mono muted">{item.code}</span>
                        </div>
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          Dari: <strong>{item.requesterName}</strong> · {REQUEST_CATEGORY_LABELS[item.category]}
                          {item.projectCode ? ` · ${item.projectCode}` : ''}
                        </div>
                        <div className="chip-list" style={{ marginTop: 2 }}>
                          <span className="badge badge-neutral">{REQUEST_STATUS_LABELS[item.status]}</span>
                          {item.assignedToName ? <span className="badge badge-blue">→ {item.assignedToName.split(' ')[0]}</span> : null}
                          {item.dueDate ? <span className="badge badge-warn">Due {formatShortDate(item.dueDate)}</span> : null}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel daftar request">
          <table className="data-table responsive-table">
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col">Kuadran</th>
                <th scope="col">Kategori</th>
                <th scope="col">Pengaju</th>
                <th scope="col">Status</th>
                <th scope="col">Delegasi / PIC</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="muted">Belum ada request yang sesuai filter.</td></tr>
              ) : filtered.map((item) => (
                <tr key={item.id} style={{ cursor: 'pointer' }} onClick={() => openTriage(item)}>
                  <th scope="row">
                    <div>{item.title}</div>
                    <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>
                      <span className="mono">{item.code}</span>
                      {item.productName ? ` · ${item.productName}` : ''}
                      {item.updatedByName ? ` · diubah ${item.updatedByName}` : ''}
                    </div>
                  </th>
                  <td data-label="Kuadran">
                    <span className={MATRIX_QUADRANT_META[item.quadrant].cls}>{item.quadrant}</span>
                  </td>
                  <td data-label="Kategori">{REQUEST_CATEGORY_LABELS[item.category]}</td>
                  <td data-label="Pengaju">{item.requesterName}</td>
                  <td data-label="Status"><span className="badge badge-neutral">{REQUEST_STATUS_LABELS[item.status]}</span></td>
                  <td data-label="Delegasi">{item.assignedToName || '—'}</td>
                  <td data-label="Target" className="num">{formatShortDate(item.dueDate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ModalDialog open={createOpen} title="Ajukan Request ke Leader Team" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate}>
          <div className="dialog-body form-stack">
            {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
            <label className="field">
              <span className="field-label">Judul Kebutuhan / Request</span>
              <input className="input" required minLength={3} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Butuh backup SE untuk PoV Fortigate di PT ABC" />
            </label>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Kategori</span>
                <select className="select" value={category} onChange={(e) => setCategory(e.target.value as RequestCategory)}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{REQUEST_CATEGORY_LABELS[c]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Target Dibutuhkan (opsional)</span>
                <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Urgency (Mendesak?)</span>
                <select className="select" value={urgency} onChange={(e) => setUrgency(e.target.value as MatrixLevel)}>
                  <option value="high">Tinggi (Mendesak)</option>
                  <option value="low">Rendah (Tidak Mendesak)</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Impact (Dampak ke Project/Client?)</span>
                <select className="select" value={impact} onChange={(e) => setImpact(e.target.value as MatrixLevel)}>
                  <option value="high">Tinggi (Berdampak Besar)</option>
                  <option value="low">Rendah (Dampak Kecil)</option>
                </select>
              </label>
            </div>
            <div className="card" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span className="muted" style={{ fontSize: 12.5 }}>Masuk ke kuadran:</span>
              <span className={MATRIX_QUADRANT_META[previewQuadrant].cls}>{MATRIX_QUADRANT_META[previewQuadrant].title}</span>
            </div>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Tautkan ke Project (opsional)</span>
                <select className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">Tidak ditautkan</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.clientName}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Produk Terkait (opsional)</span>
                <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">Tidak spesifik</option>
                  {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
            </div>
            <label className="field">
              <span className="field-label">Detail / Konteks</span>
              <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Jelaskan apa yang dibutuhkan, risiko bila tertunda, atau opsi solusi..." />
            </label>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Mengirim...' : 'Kirim Request'}</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(selected)} title={selected ? `${selected.code} — ${selected.title}` : 'Detail Request'} onClose={() => setSelected(null)}>
        {selected ? (
          <form onSubmit={handleSaveTriage}>
            <div className="dialog-body form-stack">
              {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
              <div className="chip-list">
                <span className={MATRIX_QUADRANT_META[selected.quadrant].cls}>{MATRIX_QUADRANT_META[selected.quadrant].title}</span>
                <span className="badge badge-neutral">{REQUEST_CATEGORY_LABELS[selected.category]}</span>
                <span className="badge badge-blue">Pengaju: {selected.requesterName}</span>
                {selected.projectId && selected.projectCode ? (
                  <button
                    type="button"
                    className="badge badge-accent"
                    onClick={() => {
                      const targetId = selected.projectId!;
                      setSelected(null);
                      onOpenProject(targetId);
                    }}
                  >
                    Buka {selected.projectCode}
                  </button>
                ) : null}
              </div>

              {selected.description ? (
                <div className="card" style={{ padding: 12, whiteSpace: 'pre-wrap' }}>{selected.description}</div>
              ) : null}

              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Urgency</span>
                  <select className="select" disabled={!isLead && !(selected.requesterId === user.id && selected.status === 'open')} value={editUrgency} onChange={(e) => setEditUrgency(e.target.value as MatrixLevel)}>
                    <option value="high">Tinggi</option>
                    <option value="low">Rendah</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Impact</span>
                  <select className="select" disabled={!isLead && !(selected.requesterId === user.id && selected.status === 'open')} value={editImpact} onChange={(e) => setEditImpact(e.target.value as MatrixLevel)}>
                    <option value="high">Tinggi</option>
                    <option value="low">Rendah</option>
                  </select>
                </label>
              </div>

              {isLead ? (
                <>
                  <div className="form-grid">
                    <label className="field">
                      <span className="field-label">Keputusan / Status</span>
                      <select className="select" value={editStatus} onChange={(e) => setEditStatus(e.target.value as RequestStatus)}>
                        {STATUSES.map((s) => <option key={s} value={s}>{REQUEST_STATUS_LABELS[s]}</option>)}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Delegasikan ke Member (opsional)</span>
                      <select className="select" value={editAssignedTo} onChange={(e) => setEditAssignedTo(e.target.value)}>
                        <option value="">Leader langsung / Belum ada</option>
                        {users.filter((u) => u.isActive).map((u) => (
                          <option key={u.id} value={u.id}>{u.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="field">
                    <span className="field-label">Catatan / Keputusan Leader Team</span>
                    <textarea className="textarea" value={editResponse} onChange={(e) => setEditResponse(e.target.value)} placeholder="Arahan tindakan, alasan ditunda/didelegasikan, atau jadwal tindak lanjut..." />
                  </label>
                </>
              ) : selected.leaderResponse ? (
                <div className="banner banner-ok" style={{ margin: 0 }}>
                  <strong>Keputusan Leader:</strong> {selected.leaderResponse}
                </div>
              ) : null}
            </div>
            <div className="dialog-footer" style={{ justifyContent: 'space-between' }}>
              {isAdmin(user) || (selected.requesterId === user.id && selected.status === 'open') ? (
                <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void handleDelete(selected)}>
                  <IconTrash size={14} /> Hapus
                </button>
              ) : <span />}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setSelected(null)}>Tutup</button>
                {isLead || (selected.requesterId === user.id && selected.status === 'open') ? (
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Menyimpan...' : 'Simpan'}
                  </button>
                ) : null}
              </div>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </section>
  );
}
