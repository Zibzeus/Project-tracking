import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import {
  canEditProjectClient,
  DOC_CATEGORIES,
  DOC_CATEGORY_LABELS,
  type DocCategory,
  formatBytes,
  formatDateTime,
  isAdmin,
  isLeaderOrAdmin,
  maskCustomerName,
  PRIORITIES,
  PRIORITY_LABELS,
  type ProductItem,
  type ProjectDetail,
  type ProjectDocument,
  type ProjectPriority,
  type ProjectStage,
  type ProjectStatus,
  type SizingQuote,
  STAGE_LABELS,
  stagesForTrack,
  STATUS_LABELS,
  STATUSES,
  type User,
} from '../types';
import { IconArrowRight, IconDownload, IconFile, IconTrash, IconUpload } from './Icons';
import { ModalDialog } from './ModalDialog';
import { exportBomCsv } from './SizingHubView';

interface ProjectDetailDialogProps {
  projectId: string | null;
  user: User;
  users: User[];
  products: ProductItem[];
  privacyMask: boolean;
  onClose: () => void;
  onChanged: () => void;
  onDeleted: () => void;
}

const PREVIEWABLE_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain']);

export function ProjectDetailDialog({
  projectId,
  user,
  users,
  products,
  privacyMask,
  onClose,
  onChanged,
  onDeleted,
}: ProjectDetailDialogProps) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [projectQuotes, setProjectQuotes] = useState<SizingQuote[]>([]);
  const [tab, setTab] = useState<'overview' | 'updates' | 'documents' | 'bom'>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editTitle, setEditTitle] = useState('');
  const [editClient, setEditClient] = useState('');
  const [editPartner, setEditPartner] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editStage, setEditStage] = useState<ProjectStage>('discovery');
  const [editStatus, setEditStatus] = useState<ProjectStatus>('in_progress');
  const [editPriority, setEditPriority] = useState<ProjectPriority>('medium');
  const [editProgress, setEditProgress] = useState(0);
  const [editNextAction, setEditNextAction] = useState('');
  const [editChallenges, setEditChallenges] = useState('');
  const [editNoActivity, setEditNoActivity] = useState(false);
  const [editTarget, setEditTarget] = useState('');
  const [editProductIds, setEditProductIds] = useState<string[]>([]);

  const [memberUserId, setMemberUserId] = useState('');
  const [memberRole, setMemberRole] = useState<'pic' | 'sub_pic'>('sub_pic');
  const [handoverNote, setHandoverNote] = useState('');
  const [handoverPicId, setHandoverPicId] = useState('');
  const [showHandoverForm, setShowHandoverForm] = useState(false);

  const [updateNote, setUpdateNote] = useState('');
  const [updateNextAction, setUpdateNextAction] = useState('');
  const [updateBlocker, setUpdateBlocker] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(0);

  const [docCategory, setDocCategory] = useState<DocCategory>('proposal');
  const [docVersion, setDocVersion] = useState('');
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [uploadText, setUploadText] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ doc: ProjectDocument; url: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function syncDrafts(next: ProjectDetail) {
    setEditTitle(next.project.title);
    setEditClient(next.project.clientName);
    setEditPartner(next.project.partnerName);
    setEditDesc(next.project.description);
    setEditStage(next.project.stage);
    setEditStatus(next.project.status);
    setEditPriority(next.project.priority);
    setEditProgress(next.project.progress);
    setEditNextAction(next.project.nextAction);
    setEditChallenges(next.project.challenges);
    setEditNoActivity(next.project.noCurrentActivity);
    setEditTarget(next.project.targetDate || '');
    setEditProductIds(next.project.products.map((p) => p.id));
    setUpdateProgress(next.project.progress);
    setUpdateNextAction(next.project.nextAction);
  }

  useEffect(() => {
    if (!projectId) {
      setDetail(null);
      setError(null);
      setNotice(null);
      setTab('overview');
      setShowHandoverForm(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setNotice(null);
    setTab('overview');
    setShowHandoverForm(false);
    api.getProject(projectId, controller.signal)
      .then((res) => {
        setDetail(res);
        syncDrafts(res);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Gagal memuat detail project.');
      })
      .finally(() => setLoading(false));
    api.listSizingQuotes(projectId, controller.signal)
      .then((res) => setProjectQuotes(res.quotes))
      .catch(() => setProjectQuotes([]));
    return () => controller.abort();
  }, [projectId]);

  useEffect(() => {
    return () => {
      if (previewDoc) URL.revokeObjectURL(previewDoc.url);
    };
  }, [previewDoc]);

  const canEdit = detail ? canEditProjectClient(detail.project, user) : false;

  async function handleSaveOverview(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateProject(detail.project.id, {
        title: editTitle,
        clientName: editClient,
        partnerName: editPartner,
        description: editDesc,
        stage: editStage,
        status: editStatus,
        priority: editPriority,
        progress: editProgress,
        nextAction: editNextAction,
        challenges: editChallenges,
        noCurrentActivity: editNoActivity,
        productIds: editProductIds,
        targetDate: editTarget || null,
      });
      setDetail(updated);
      syncDrafts(updated);
      setNotice('Perubahan project tersimpan.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleHandoverSubmit(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const newMembers = handoverPicId ? [{ userId: handoverPicId, assignmentRole: 'pic' as const }] : [];
      const updated = await api.handoverProject(detail.project.id, {
        note: handoverNote,
        newMembers,
      });
      setDetail(updated);
      syncDrafts(updated);
      setShowHandoverForm(false);
      setHandoverNote('');
      setHandoverPicId('');
      setNotice('Handover berhasil! Project kini berada di Dashboard Post-Sales dengan seluruh histori & dokumen lokal tetap aman.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal melakukan handover.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignMember(targetId: string, role: 'pic' | 'sub_pic') {
    if (!detail || !targetId) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.assignMember(detail.project.id, { userId: targetId, assignmentRole: role });
      setDetail(updated);
      setMemberUserId('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan anggota.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(targetId: string) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.removeMember(detail.project.id, targetId);
      setDetail(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus anggota.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddUpdate(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.addProjectUpdate(detail.project.id, {
        note: updateNote,
        nextAction: updateNextAction,
        isBlocker: updateBlocker,
        progress: updateProgress,
      });
      setDetail(updated);
      syncDrafts(updated);
      setUpdateNote('');
      setUpdateBlocker(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim update progress.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFileSelect(file: File | null) {
    if (!file || !detail) return;
    setError(null);
    setNotice(null);
    setUploadPercent(0);
    setUploadText(`Mengunggah ${file.name}...`);
    try {
      await api.uploadDocumentChunked(
        detail.project.id,
        file,
        docCategory,
        docVersion,
        (percent, chunkIndex, totalChunks) => {
          setUploadPercent(percent);
          setUploadText(`Mengunggah bagian ${chunkIndex}/${totalChunks} (${percent}%)...`);
        }
      );
      const refreshed = await api.getProject(detail.project.id);
      setDetail(refreshed);
      setDocVersion('');
      setNotice(`Dokumen "${file.name}" berhasil disimpan di server lokal.`);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah dokumen.');
    } finally {
      setUploadPercent(null);
      setUploadText('');
    }
  }

  async function handleDownload(doc: ProjectDocument) {
    try {
      const url = await api.fetchDocumentBlobUrl(doc.id, false);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.originalName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunduh dokumen.');
    }
  }

  async function handlePreview(doc: ProjectDocument) {
    try {
      if (previewDoc) URL.revokeObjectURL(previewDoc.url);
      const url = await api.fetchDocumentBlobUrl(doc.id, true);
      setPreviewDoc({ doc, url });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka pratinjau dokumen.');
    }
  }

  async function handleDeleteDoc(doc: ProjectDocument) {
    if (!window.confirm(`Hapus dokumen "${doc.originalName}" dari server lokal?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteDocument(doc.id);
      const refreshed = await api.getProject(detail!.project.id);
      setDetail(refreshed);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus dokumen.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteProject() {
    if (!detail) return;
    if (!window.confirm(`Hapus project "${detail.project.title}" beserta seluruh dokumennya?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteProject(detail.project.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus project.');
    } finally {
      setBusy(false);
    }
  }

  const stepperStages: ProjectStage[] = detail ? stagesForTrack(detail.project.track).filter((s) => s !== 'lost_dropped') : [];
  const currentStepIdx = detail ? stepperStages.indexOf(detail.project.stage) : -1;

  return (
    <>
      <ModalDialog
        open={Boolean(projectId)}
        title={detail ? `${detail.project.code} · ${maskCustomerName(detail.project.clientName, privacyMask)}` : 'Detail Project'}
        onClose={onClose}
        wide
      >
        <div className="dialog-body">
          {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
          {notice ? <div className="banner banner-ok">{notice}</div> : null}

          {loading || !detail ? (
            <p className="muted">Memuat detail project...</p>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <div className="chip-list">
                  <span className={detail.project.track === 'postsales' ? 'badge badge-ok' : 'badge badge-accent'}>
                    {detail.project.track === 'postsales' ? 'Post-Sales' : 'Presales'}
                  </span>
                  <span className="badge badge-neutral">{STAGE_LABELS[detail.project.stage]}</span>
                  {detail.project.daysIdle > 7 ? <span className="badge badge-warn">{detail.project.daysIdle}d idle</span> : null}
                </div>
                {canEdit && detail.project.track === 'presales' && detail.project.stage !== 'lost_dropped' ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setShowHandoverForm((v) => !v)}
                  >
                    <IconArrowRight size={14} />
                    Handover ke Post-Sales
                  </button>
                ) : null}
              </div>

              <div className="stepper" aria-label="Tahap project">
                {stepperStages.map((st, idx) => (
                  <div
                    key={st}
                    className={idx === currentStepIdx ? 'step-item current' : idx < currentStepIdx ? 'step-item done' : 'step-item'}
                  >
                    {STAGE_LABELS[st]}
                  </div>
                ))}
              </div>

              {showHandoverForm ? (
                <form className="card form-stack" style={{ marginBottom: 12, padding: 14, borderColor: 'var(--accent)' }} onSubmit={handleHandoverSubmit}>
                  <strong>Konfirmasi Handover ke Post-Sales</strong>
                  <div className="form-grid">
                    <label className="field">
                      <span className="field-label">PIC Post-Sales Baru (opsional)</span>
                      <select className="select" value={handoverPicId} onChange={(e) => setHandoverPicId(e.target.value)}>
                        <option value="">Pertahankan tim PIC saat ini</option>
                        {users.filter((u) => u.isActive).map((u) => (
                          <option key={u.id} value={u.id}>{u.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Catatan Handover</span>
                      <input
                        className="input"
                        value={handoverNote}
                        onChange={(e) => setHandoverNote(e.target.value)}
                        placeholder="PO diterima, lanjut staging & kickoff..."
                      />
                    </label>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                    <button type="button" className="btn btn-sm" onClick={() => setShowHandoverForm(false)}>Batal</button>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Konfirmasi Handover</button>
                  </div>
                </form>
              ) : null}

              <div className="tablist" role="tablist" aria-label="Tab detail project">
                <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>
                  Overview, Produk &amp; PIC
                </button>
                <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'updates'} onClick={() => setTab('updates')}>
                  Timeline ({detail.updates.length})
                </button>
                <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'documents'} onClick={() => setTab('documents')}>
                  Dokumen Lokal ({detail.documents.length})
                </button>
                <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'bom'} onClick={() => setTab('bom')}>
                  BOM &amp; Sizing ({projectQuotes.length})
                </button>
              </div>

              {tab === 'overview' ? (
                <div className="form-stack">
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                      <strong>PIC &amp; Sub-PIC</strong>
                      {!detail.project.myAssignmentRole ? (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleAssignMember(user.id, 'sub_pic')}>
                            + Saya Sub-PIC
                          </button>
                          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleAssignMember(user.id, 'pic')}>
                            + Saya PIC
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div className="chip-list" style={{ marginBottom: 10 }}>
                      {detail.project.members.length === 0 ? (
                        <span className="muted" style={{ fontSize: 12.5 }}>Belum ada PIC / Sub-PIC.</span>
                      ) : detail.project.members.map((m) => {
                        const canRemove =
                          isLeaderOrAdmin(user) ||
                          detail.project.createdBy === user.id ||
                          detail.project.myAssignmentRole === 'pic' ||
                          m.userId === user.id;
                        return (
                          <span key={m.userId} className="member-pill">
                            <strong>{m.assignmentRole === 'pic' ? 'PIC' : 'Sub'}:</strong> {m.name}
                            {canRemove ? (
                              <button
                                type="button"
                                style={{ background: 'none', border: 'none', padding: 0, color: 'var(--rose)' }}
                                aria-label={`Hapus ${m.name}`}
                                onClick={() => void handleRemoveMember(m.userId)}
                              >
                                ×
                              </button>
                            ) : null}
                          </span>
                        );
                      })}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <select
                        className="select"
                        style={{ flex: 1, minWidth: 180 }}
                        value={memberUserId}
                        onChange={(e) => setMemberUserId(e.target.value)}
                      >
                        <option value="">Tambah anggota manual...</option>
                        {users.filter((u) => u.isActive).map((u) => (
                          <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
                        ))}
                      </select>
                      <select className="select" style={{ width: 118 }} value={memberRole} onChange={(e) => setMemberRole(e.target.value as 'pic' | 'sub_pic')}>
                        <option value="pic">PIC</option>
                        <option value="sub_pic">Sub-PIC</option>
                      </select>
                      <button type="button" className="btn" disabled={!memberUserId || busy} onClick={() => void handleAssignMember(memberUserId, memberRole)}>
                        Tambahkan
                      </button>
                    </div>
                  </div>

                  <form className="form-stack" onSubmit={handleSaveOverview}>
                    <div className="form-grid">
                      <label className="field">
                        <span className="field-label">Judul Project</span>
                        <input className="input" value={editTitle} disabled={!canEdit} onChange={(e) => setEditTitle(e.target.value)} required />
                      </label>
                      <label className="field">
                        <span className="field-label">End-Customer</span>
                        <input className="input" value={editClient} disabled={!canEdit} onChange={(e) => setEditClient(e.target.value)} required />
                      </label>
                      <label className="field">
                        <span className="field-label">Partner / Reseller</span>
                        <input className="input" value={editPartner} disabled={!canEdit} onChange={(e) => setEditPartner(e.target.value)} />
                      </label>
                      <label className="field">
                        <span className="field-label">Stage</span>
                        <select className="select" value={editStage} disabled={!canEdit} onChange={(e) => setEditStage(e.target.value as ProjectStage)}>
                          {stagesForTrack(detail.project.track).map((s) => (
                            <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span className="field-label">Status</span>
                        <select className="select" value={editStatus} disabled={!canEdit} onChange={(e) => setEditStatus(e.target.value as ProjectStatus)}>
                          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                        </select>
                      </label>
                      <label className="field">
                        <span className="field-label">Prioritas</span>
                        <select className="select" value={editPriority} disabled={!canEdit} onChange={(e) => setEditPriority(e.target.value as ProjectPriority)}>
                          {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                        </select>
                      </label>
                      <label className="field">
                        <span className="field-label">Target Tanggal / BAST</span>
                        <input className="input" type="date" value={editTarget} disabled={!canEdit} onChange={(e) => setEditTarget(e.target.value)} />
                      </label>
                      <label className="checkbox-card" style={{ alignSelf: 'end' }}>
                        <input type="checkbox" checked={editNoActivity} disabled={!canEdit} onChange={(e) => setEditNoActivity(e.target.checked)} />
                        No current activity (tidak dihitung ke beban aktif)
                      </label>
                    </div>

                    {products.length > 0 ? (
                      <div className="field">
                        <span className="field-label">Produk Terkait</span>
                        <div className="checkbox-grid">
                          {products.filter((p) => p.isActive).map((prod) => (
                            <label key={prod.id} className="checkbox-card">
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={editProductIds.includes(prod.id)}
                                onChange={() =>
                                  setEditProductIds((prev) =>
                                    prev.includes(prod.id) ? prev.filter((id) => id !== prod.id) : [...prev, prod.id]
                                  )
                                }
                              />
                              <span><strong>{prod.name}</strong> {prod.vendor ? <span className="muted">· {prod.vendor}</span> : null}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <label className="field">
                      <span className="field-label">Next Action</span>
                      <input className="input" value={editNextAction} disabled={!canEdit} onChange={(e) => setEditNextAction(e.target.value)} />
                    </label>

                    <label className="field">
                      <span className="field-label">Challenges / Risiko / Blocker</span>
                      <textarea className="textarea" value={editChallenges} disabled={!canEdit} onChange={(e) => setEditChallenges(e.target.value)} />
                    </label>

                    <label className="field">
                      <span className="field-label">Progress: <strong className="num">{editProgress}%</strong></span>
                      <input type="range" min={0} max={100} value={editProgress} disabled={!canEdit} onChange={(e) => setEditProgress(Number(e.target.value))} />
                    </label>

                    <label className="field">
                      <span className="field-label">Deskripsi / Ruang Lingkup</span>
                      <textarea className="textarea" value={editDesc} disabled={!canEdit} onChange={(e) => setEditDesc(e.target.value)} />
                    </label>

                    {canEdit ? (
                      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        {isAdmin(user) ? (
                          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void handleDeleteProject()}>
                            <IconTrash size={14} /> Hapus Project
                          </button>
                        ) : <span />}
                        <button type="submit" className="btn btn-primary" disabled={busy}>
                          {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
                        </button>
                      </div>
                    ) : null}
                  </form>
                </div>
              ) : null}

              {tab === 'updates' ? (
                <div className="form-stack">
                  {canEdit ? (
                    <form className="card form-stack" style={{ padding: 13 }} onSubmit={handleAddUpdate}>
                      <label className="field">
                        <span className="field-label">Activity Log / Update Progress</span>
                        <textarea className="textarea" required minLength={2} value={updateNote} onChange={(e) => setUpdateNote(e.target.value)} placeholder="Catatan meeting, hasil PoV, progres implementasi, atau kendala..." />
                      </label>
                      <label className="field">
                        <span className="field-label">Next Action terbaru</span>
                        <input className="input" value={updateNextAction} onChange={(e) => setUpdateNextAction(e.target.value)} />
                      </label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                          <input type="checkbox" checked={updateBlocker} onChange={(e) => setUpdateBlocker(e.target.checked)} />
                          Tandai sebagai Blocker
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                          Progress:
                          <input className="input num" type="number" min={0} max={100} style={{ width: 70, minHeight: 28 }} value={updateProgress} onChange={(e) => setUpdateProgress(Number(e.target.value))} /> %
                        </label>
                        <button type="submit" className="btn btn-primary btn-sm" style={{ marginInlineStart: 'auto' }} disabled={busy}>
                          Kirim Update
                        </button>
                      </div>
                    </form>
                  ) : null}
                  <div className="timeline">
                    {detail.updates.map((upd) => (
                      <div key={upd.id} className={upd.isBlocker ? 'timeline-item blocker' : 'timeline-item'}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, fontSize: 12 }}>
                          <strong>{upd.authorName} {upd.isBlocker ? <span className="badge badge-danger">Blocker</span> : null}</strong>
                          <span className="muted num">{formatDateTime(upd.createdAt)} · {upd.progressSnapshot}%</span>
                        </div>
                        <p style={{ margin: '5px 0 0', whiteSpace: 'pre-wrap' }}>{upd.note}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {tab === 'documents' ? (
                <div className="form-stack">
                  {canEdit ? (
                    <div className="card form-stack" style={{ padding: 13 }}>
                      <div className="form-grid">
                        <label className="field">
                          <span className="field-label">Kategori</span>
                          <select className="select" value={docCategory} onChange={(e) => setDocCategory(e.target.value as DocCategory)}>
                            {DOC_CATEGORIES.map((cat) => <option key={cat} value={cat}>{DOC_CATEGORY_LABELS[cat]}</option>)}
                          </select>
                        </label>
                        <label className="field">
                          <span className="field-label">Catatan Versi</span>
                          <input className="input" value={docVersion} onChange={(e) => setDocVersion(e.target.value)} placeholder="Contoh: v1.2 revisi harga" />
                        </label>
                      </div>
                      <label className="btn" style={{ alignSelf: 'flex-start', cursor: uploadPercent !== null ? 'not-allowed' : 'pointer' }}>
                        <IconUpload size={15} />
                        Pilih &amp; Unggah File (Tanpa Batas Ukuran)
                        <input
                          type="file"
                          className="sr-only"
                          disabled={uploadPercent !== null}
                          onChange={(e) => {
                            void handleFileSelect(e.target.files?.[0] || null);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <div className="muted" style={{ fontSize: 12 }}>Chunked upload 16 MB langsung ke disk server lokal (aman melewati limit 100 MB Cloudflare).</div>
                      {uploadPercent !== null ? (
                        <div>
                          <div style={{ fontSize: 12, marginBottom: 4 }}>{uploadText}</div>
                          <div className="progress-track"><div className="progress-fill" style={{ width: `${uploadPercent}%` }} /></div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {detail.documents.length === 0 ? (
                    <div className="empty-state" style={{ padding: '22px 12px' }}>Belum ada dokumen tersimpan.</div>
                  ) : (
                    <div className="list-stack">
                      {detail.documents.map((doc) => {
                        const canPreview = PREVIEWABLE_MIMES.has(doc.mimeType);
                        return (
                          <div key={doc.id} className="list-row">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
                              <IconFile size={17} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{doc.originalName}</div>
                                <div className="muted" style={{ fontSize: 11.5 }}>
                                  {DOC_CATEGORY_LABELS[doc.category]} · {formatBytes(doc.sizeBytes)}
                                  {doc.versionNote ? ` · ${doc.versionNote}` : ''} · {doc.uploaderName}
                                </div>
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              {canPreview ? <button type="button" className="btn btn-sm" onClick={() => void handlePreview(doc)}>Pratinjau</button> : null}
                              <button type="button" className="btn btn-sm" onClick={() => void handleDownload(doc)}>
                                <IconDownload size={14} /> Unduh
                              </button>
                              {canEdit || doc.uploadedBy === user.id ? (
                                <button type="button" className="btn btn-icon btn-danger" aria-label={`Hapus ${doc.originalName}`} onClick={() => void handleDeleteDoc(doc)}>
                                  <IconTrash size={14} />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}

              {tab === 'bom' ? (
                <div className="form-stack">
                  {projectQuotes.length === 0 ? (
                    <div className="empty-state" style={{ padding: '22px 12px' }}>
                      Belum ada BOM / VM Sizing quote tertaut ke project ini. Buat dari menu <strong>BOM &amp; VM Sizing</strong> lalu tautkan ke <span className="mono">{detail.project.code}</span>.
                    </div>
                  ) : (
                    projectQuotes.map((q) => (
                      <div key={q.id} className="card form-stack" style={{ padding: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                          <div>
                            <strong>{q.title}</strong>{' '}
                            <span className="mono muted">{q.code}</span>{' '}
                            <span className="badge badge-neutral">v{q.versionNum}</span>{' '}
                            {q.isPrimary ? <span className="badge badge-ok">Primary</span> : null}
                          </div>
                          <button type="button" className="btn btn-sm" onClick={() => exportBomCsv(`${q.code}-${q.title}`, q.bomItems)}>
                            <IconDownload size={14} /> CSV
                          </button>
                        </div>
                        {q.bomItems.length > 0 ? (
                          <div className="list-stack">
                            {q.bomItems.map((it, idx) => (
                              <div key={idx} className="list-row" style={{ padding: '6px 10px', fontSize: 12 }}>
                                <span><strong className="mono">{it.sku}</strong> — {it.description}</span>
                                <span className="muted num">{it.qty}× · {it.term}</span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>
      </ModalDialog>

      <ModalDialog
        open={Boolean(previewDoc)}
        title={previewDoc ? previewDoc.doc.originalName : 'Pratinjau'}
        onClose={() => {
          if (previewDoc) URL.revokeObjectURL(previewDoc.url);
          setPreviewDoc(null);
        }}
        wide
      >
        <div className="dialog-body">
          {previewDoc ? (
            previewDoc.doc.mimeType.startsWith('image/') ? (
              <img src={previewDoc.url} alt={previewDoc.doc.originalName} style={{ maxWidth: '100%', height: 'auto', display: 'block', margin: '0 auto', borderRadius: 8 }} />
            ) : (
              <iframe src={previewDoc.url} title={previewDoc.doc.originalName} style={{ width: '100%', height: '70vh', border: '1px solid var(--border)', borderRadius: 8 }} />
            )
          ) : null}
        </div>
      </ModalDialog>
    </>
  );
}
