import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import {
  AUDIT_ACTION_LABELS,
  canEditProjectClient,
  CONTACT_ROLE_LABELS,
  CRITERIA_STATUS_LABELS,
  type CriteriaStatus,
  DOC_CATEGORIES,
  DOC_CATEGORY_LABELS,
  type DocCategory,
  formatBytes,
  formatDateTimeWib,
  formatShortDate,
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
  type StakeholderContact,
  STATUS_LABELS,
  STATUSES,
  type User,
} from '../types';
import {
  IconArrowLeft,
  IconArrowRight,
  IconDownload,
  IconFile,
  IconPlus,
  IconTrash,
  IconUpload,
} from './Icons';
import { ModalDialog } from './ModalDialog';
import { exportBomCsv } from './SizingHubView';

interface ProjectWorkspaceViewProps {
  projectId: string;
  user: User;
  users: User[];
  products: ProductItem[];
  contacts: StakeholderContact[];
  privacyMask: boolean;
  onBack: () => void;
  onChanged: () => void;
  onDeleted: () => void;
  onOpenPovs: () => void;
}

const PREVIEWABLE_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain']);
const CUSTOM_STAGE_VALUE = '__custom__';

export function renderFeedText(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const hasBullets = lines.length > 1 || lines.some((l) => /^[-•*]\s+/.test(l));
  if (!hasBullets) {
    return <p style={{ margin: '6px 0 0', fontSize: 13 }}>{lines[0]}</p>;
  }
  return (
    <ul className="feed-bullets">
      {lines.map((line, idx) => (
        <li key={idx}>{line.replace(/^[-•*]\s+/, '')}</li>
      ))}
    </ul>
  );
}

export function ProjectWorkspaceView({
  projectId,
  user,
  users,
  products,
  contacts,
  privacyMask,
  onBack,
  onChanged,
  onDeleted,
  onOpenPovs,
}: ProjectWorkspaceViewProps) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [projectQuotes, setProjectQuotes] = useState<SizingQuote[]>([]);
  const [tab, setTab] = useState<'execution' | 'details' | 'documents' | 'bom' | 'audit'>('execution');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Overview / Edit Detail drafts
  const [editTitle, setEditTitle] = useState('');
  const [editClient, setEditClient] = useState('');
  const [editPartner, setEditPartner] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editStage, setEditStage] = useState<ProjectStage>('discovery');
  const [editCustomStage, setEditCustomStage] = useState('');
  const [editStatus, setEditStatus] = useState<ProjectStatus>('in_progress');
  const [editPriority, setEditPriority] = useState<ProjectPriority>('medium');
  const [editProgress, setEditProgress] = useState(0);
  const [editNextAction, setEditNextAction] = useState('');
  const [editChallenges, setEditChallenges] = useState('');
  const [editNoActivity, setEditNoActivity] = useState(false);
  const [editTarget, setEditTarget] = useState('');
  const [editProductIds, setEditProductIds] = useState<string[]>([]);
  const [editPmContactId, setEditPmContactId] = useState('');
  const [editPrincipalIds, setEditPrincipalIds] = useState<string[]>([]);

  // Members & handover
  const [memberUserId, setMemberUserId] = useState('');
  const [memberRole, setMemberRole] = useState<'pic' | 'sub_pic'>('sub_pic');
  const [memberReason, setMemberReason] = useState('');
  const [handoverNote, setHandoverNote] = useState('');
  const [handoverPicId, setHandoverPicId] = useState('');
  const [showHandoverForm, setShowHandoverForm] = useState(false);

  // Execution Feed composer
  const [feedStageSel, setFeedStageSel] = useState<string>('discovery');
  const [feedCustomStage, setFeedCustomStage] = useState('');
  const [feedNote, setFeedNote] = useState('');
  const [feedNextAction, setFeedNextAction] = useState('');
  const [feedBlocker, setFeedBlocker] = useState(false);
  const [feedProgress, setFeedProgress] = useState(0);

  // Success criteria
  const [addingCrit, setAddingCrit] = useState(false);
  const [newCritTitle, setNewCritTitle] = useState('');

  // Documents
  const [docCategory, setDocCategory] = useState<DocCategory>('proposal');
  const [docVersion, setDocVersion] = useState('');
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [uploadText, setUploadText] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ doc: ProjectDocument; url: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const syncDrafts = useCallback((next: ProjectDetail) => {
    setEditTitle(next.project.title);
    setEditClient(next.project.clientName);
    setEditPartner(next.project.partnerName);
    setEditDesc(next.project.description);
    setEditStage(next.project.stage);
    setEditCustomStage(next.project.customStage || '');
    setEditStatus(next.project.status);
    setEditPriority(next.project.priority);
    setEditProgress(next.project.progress);
    setEditNextAction(next.project.nextAction);
    setEditChallenges(next.project.challenges);
    setEditNoActivity(next.project.noCurrentActivity);
    setEditTarget(next.project.targetDate || '');
    setEditProductIds(next.project.products.map((p) => p.id));
    setEditPmContactId(next.project.pmContactId || '');
    setEditPrincipalIds((next.project.principals || []).map((c) => c.id));
    setFeedProgress(next.project.progress);
    if (next.project.customStage) {
      setFeedStageSel(CUSTOM_STAGE_VALUE);
      setFeedCustomStage(next.project.customStage);
    } else {
      setFeedStageSel(next.project.stage);
      setFeedCustomStage('');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setNotice(null);
    setTab('execution');
    setShowHandoverForm(false);
    setAddingCrit(false);
    api.getProject(projectId, controller.signal)
      .then((res) => {
        setDetail(res);
        syncDrafts(res);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Gagal memuat workspace project.');
      })
      .finally(() => setLoading(false));
    api.listSizingQuotes(projectId, controller.signal)
      .then((res) => setProjectQuotes(res.quotes))
      .catch(() => setProjectQuotes([]));
    return () => controller.abort();
  }, [projectId, syncDrafts]);

  useEffect(() => {
    return () => {
      if (previewDoc) URL.revokeObjectURL(previewDoc.url);
    };
  }, [previewDoc]);

  const canEdit = detail ? canEditProjectClient(detail.project, user) : false;

  async function handlePostFeed(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const isCustom = feedStageSel === CUSTOM_STAGE_VALUE;
      if (isCustom && feedCustomStage.trim().length < 2) {
        setError('Nama custom stage wajib diisi minimal 2 karakter.');
        setBusy(false);
        return;
      }
      const updated = await api.addProjectUpdate(detail.project.id, {
        note: feedNote,
        nextAction: feedNextAction.trim() ? feedNextAction : undefined,
        stage: isCustom ? detail.project.stage : (feedStageSel as ProjectStage),
        customStage: isCustom ? feedCustomStage.trim() : '',
        isBlocker: feedBlocker,
        progress: feedProgress,
      });
      setDetail(updated);
      syncDrafts(updated);
      setFeedNote('');
      setFeedNextAction('');
      setFeedBlocker(false);
      setNotice('Update berhasil diposting ke chronological feed & tercatat di riwayat perubahan.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memposting update.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCriterion(event: FormEvent) {
    event.preventDefault();
    if (!detail || !newCritTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.addProjectCriterion(detail.project.id, { title: newCritTitle.trim() });
      setDetail(updated);
      setNewCritTitle('');
      setAddingCrit(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah use case.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateCriterion(cid: string, status: CriteriaStatus) {
    if (!detail) return;
    try {
      const updated = await api.updateProjectCriterion(detail.project.id, cid, { status });
      setDetail(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status kriteria.');
    }
  }

  async function handleDeleteCriterion(cid: string) {
    if (!detail) return;
    try {
      const updated = await api.deleteProjectCriterion(detail.project.id, cid);
      setDetail(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus kriteria.');
    }
  }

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
        customStage: editCustomStage.trim(),
        status: editStatus,
        priority: editPriority,
        progress: editProgress,
        nextAction: editNextAction,
        challenges: editChallenges,
        noCurrentActivity: editNoActivity,
        targetDate: editTarget || null,
        productIds: editProductIds,
        pmContactId: editPmContactId || null,
        principalIds: editPrincipalIds,
      });
      setDetail(updated);
      syncDrafts(updated);
      setNotice('Perubahan project tersimpan & tercatat di riwayat perubahan.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan project.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignMember(targetUserId: string, role: 'pic' | 'sub_pic') {
    if (!detail || !targetUserId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.assignMember(detail.project.id, {
        userId: targetUserId,
        assignmentRole: role,
        reason: role === 'sub_pic' ? memberReason.trim() : undefined,
      });
      setDetail(updated);
      setMemberUserId('');
      setMemberReason('');
      setNotice(
        updated.pendingApproval
          ? 'Pengajuan Sub-PIC tambahan dikirim & menunggu approval Leader Team.'
          : 'Tim PIC/Sub-PIC diperbarui.'
      );
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan anggota tim.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveMember(targetUserId: string, decision: 'approve' | 'reject') {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.approveProjectMember(detail.project.id, targetUserId, decision);
      setDetail(updated);
      setNotice(decision === 'approve' ? 'Sub-PIC tambahan disetujui.' : 'Pengajuan Sub-PIC ditolak.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses approval Sub-PIC.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(targetUserId: string) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.removeMember(detail.project.id, targetUserId);
      setDetail(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus anggota tim.');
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
      const updated = await api.handoverProject(detail.project.id, {
        note: handoverNote,
        newMembers: handoverPicId ? [{ userId: handoverPicId, assignmentRole: 'pic' }] : [],
      });
      setDetail(updated);
      syncDrafts(updated);
      setShowHandoverForm(false);
      setHandoverNote('');
      setHandoverPicId('');
      setNotice('Project berhasil di-handover ke Post-Sales.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal handover project.');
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

  if (loading || !detail) {
    return (
      <section aria-label="Workspace Project">
        <button type="button" className="btn btn-sm" onClick={onBack} style={{ marginBottom: 12 }}>
          <IconArrowLeft size={14} /> Kembali
        </button>
        {error ? <div className="banner banner-error" role="alert">{error}</div> : <p className="muted">Memuat workspace project...</p>}
      </section>
    );
  }

  const p = detail.project;
  const criteria = detail.criteria || [];
  const auditLogs = detail.auditLogs || [];
  const passedCount = criteria.filter((c) => c.status === 'passed').length;
  const stepperStages: ProjectStage[] = stagesForTrack(p.track).filter((s) => s !== 'lost_dropped');
  const currentStepIdx = stepperStages.indexOf(p.stage);
  const stageBadgeText = p.customStage || STAGE_LABELS[p.stage];
  const picNames = p.members.filter((m) => m.assignmentRole === 'pic').map((m) => m.name);
  const subPicNames = p.members.filter((m) => m.assignmentRole === 'sub_pic').map((m) => m.name);

  return (
    <section aria-label={`Workspace ${p.code}`}>
      <div className="workspace-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={onBack}>
            <IconArrowLeft size={14} /> Kembali
          </button>
          <span className="muted" style={{ fontSize: 12 }}>
            {p.track === 'postsales' ? 'Post-Sales' : 'Pre-Sales Pipeline'} / <span className="mono">{p.code}</span>
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h1 className="page-title" style={{ margin: 0 }}>{maskCustomerName(p.clientName, privacyMask)}</h1>
              <span className={p.track === 'postsales' ? 'badge badge-ok' : 'badge badge-accent'}>
                {STATUS_LABELS[p.status]}
              </span>
              <span className="badge badge-blue">{stageBadgeText}</span>
              {p.daysIdle > 7 ? <span className="badge badge-warn">{p.daysIdle}d idle</span> : null}
              {p.products.map((pr) => (
                <span key={pr.id} className="badge badge-neutral">{pr.name}</span>
              ))}
              {p.linkedPov ? (
                <button type="button" className="badge badge-accent" onClick={onOpenPovs}>
                  Linked PoV: {p.linkedPov.code}
                </button>
              ) : null}
            </div>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              {p.title}{p.partnerName ? ` · Partner: ${maskCustomerName(p.partnerName, privacyMask)}` : ''}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={() => setTab('details')}>
              Edit Detail
            </button>
            {canEdit && p.track === 'presales' && p.stage !== 'lost_dropped' ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowHandoverForm((v) => !v)}>
                <IconArrowRight size={14} /> Handover ke Post-Sales
              </button>
            ) : null}
          </div>
        </div>

        <div className="workspace-meta">
          <span><strong>PIC:</strong> {picNames.length ? picNames.join(', ') : 'Unassigned'}</span>
          <span><strong>Sub-PIC:</strong> {subPicNames.length ? subPicNames.join(', ') : '—'}</span>
          <span>
            <strong>PM:</strong>{' '}
            {p.pmContact ? `${p.pmContact.name}${p.pmContact.company ? ` (${p.pmContact.company})` : ''}` : '—'}
          </span>
          <span>
            <strong>Principal:</strong>{' '}
            {(p.principals || []).length > 0
              ? (p.principals || []).map((pr) => `${pr.name} (${pr.roleType === 'principal_se' ? 'SE' : 'Sales'})`).join(', ')
              : '—'}
          </span>
          <span><strong>Target:</strong> {formatShortDate(p.targetDate)}</span>
          <span className="num"><strong>Progress:</strong> {p.progress}%</span>
          <span><strong>Dibuat oleh:</strong> {p.createdByName || '—'}</span>
          <span>
            <strong>Terakhir diubah:</strong> {p.updatedByName || p.createdByName || '—'} ·{' '}
            <span className="num">{formatDateTimeWib(p.updatedAt)}</span>
          </span>
        </div>

        <div className="stepper" aria-label="Tahap project" style={{ marginTop: 12, marginBottom: 0 }}>
          {stepperStages.map((st, idx) => (
            <div
              key={st}
              className={idx === currentStepIdx ? 'step-item current' : idx < currentStepIdx ? 'step-item done' : 'step-item'}
            >
              {STAGE_LABELS[st]}
            </div>
          ))}
        </div>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      {showHandoverForm ? (
        <form className="card form-stack" style={{ marginBottom: 14, borderColor: 'var(--accent)' }} onSubmit={handleHandoverSubmit}>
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
              <input className="input" value={handoverNote} onChange={(e) => setHandoverNote(e.target.value)} placeholder="PO diterima, lanjut staging & kickoff..." />
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setShowHandoverForm(false)}>Batal</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Konfirmasi Handover</button>
          </div>
        </form>
      ) : null}

      <div className="tablist" role="tablist" aria-label="Tab workspace project">
        <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'execution'} onClick={() => setTab('execution')}>
          Execution
        </button>
        <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'details'} onClick={() => setTab('details')}>
          Detail &amp; Tim
        </button>
        <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'documents'} onClick={() => setTab('documents')}>
          Dokumen Lokal ({detail.documents.length})
        </button>
        <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'bom'} onClick={() => setTab('bom')}>
          BOM &amp; Sizing ({projectQuotes.length})
        </button>
        <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'audit'} onClick={() => setTab('audit')}>
          Riwayat Perubahan ({auditLogs.length})
        </button>
      </div>

      {tab === 'execution' ? (
        <div className="execution-split">
          {/* LEFT COLUMN: Success Criteria / Use Cases */}
          <div className="card" style={{ alignSelf: 'start' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <div>
                <strong style={{ fontSize: 15 }}>Success Criteria</strong>
                <div className="muted num" style={{ fontSize: 12 }}>
                  {passedCount}/{criteria.length} Passed
                </div>
              </div>
              {canEdit ? (
                <button type="button" className="btn btn-sm" onClick={() => setAddingCrit((v) => !v)}>
                  <IconPlus size={13} /> Add use case
                </button>
              ) : null}
            </div>

            {addingCrit ? (
              <form className="form-stack" style={{ marginBottom: 12 }} onSubmit={handleAddCriterion}>
                <input
                  className="input"
                  autoFocus
                  required
                  value={newCritTitle}
                  onChange={(e) => setNewCritTitle(e.target.value)}
                  placeholder="Contoh: Validasi trafik East-West & deteksi lateral movement"
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => { setAddingCrit(false); setNewCritTitle(''); }}>Batal</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Simpan</button>
                </div>
              </form>
            ) : null}

            {criteria.length === 0 ? (
              <div className="empty-state" style={{ padding: '26px 14px' }}>
                Belum ada success criteria / use case pada project ini.
              </div>
            ) : (
              <div className="list-stack">
                {criteria.map((c) => (
                  <div key={c.id} className="list-row" style={{ alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 500 }}>{c.title}</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        diperbarui oleh {c.updatedByName || c.createdByName || '—'}
                      </div>
                    </div>
                    <select
                      className="select select-inline"
                      disabled={!canEdit}
                      value={c.status}
                      onChange={(e) => void handleUpdateCriterion(c.id, e.target.value as CriteriaStatus)}
                    >
                      {(['in_progress', 'passed', 'failed', 'blocked'] as CriteriaStatus[]).map((st) => (
                        <option key={st} value={st}>{CRITERIA_STATUS_LABELS[st]}</option>
                      ))}
                    </select>
                    {canEdit ? (
                      <button type="button" className="btn btn-icon btn-danger" aria-label="Hapus kriteria" onClick={() => void handleDeleteCriterion(c.id)}>
                        <IconTrash size={14} />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}

            {p.nextAction ? (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <div className="section-label" style={{ margin: '0 0 4px' }}>Current Next Action</div>
                {renderFeedText(p.nextAction)}
              </div>
            ) : null}
          </div>

          {/* RIGHT COLUMN: Chronological Feed + Composer */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong style={{ fontSize: 15 }}>Chronological feed</strong>
              <span className="muted num" style={{ fontSize: 12 }}>{detail.updates.length} entries</span>
            </div>

            {canEdit ? (
              <form className="card form-stack" style={{ marginBottom: 16 }} onSubmit={handlePostFeed}>
                <label className="field">
                  <span className="field-label">Stage</span>
                  <select className="select" value={feedStageSel} onChange={(e) => setFeedStageSel(e.target.value)}>
                    {stagesForTrack(p.track).map((st) => (
                      <option key={st} value={st}>{STAGE_LABELS[st]}</option>
                    ))}
                    <option value={CUSTOM_STAGE_VALUE}>+ Custom stage...</option>
                  </select>
                </label>

                {feedStageSel === CUSTOM_STAGE_VALUE ? (
                  <label className="field">
                    <span className="field-label">Custom stage</span>
                    <input
                      className="input"
                      value={feedCustomStage}
                      onChange={(e) => setFeedCustomStage(e.target.value)}
                      placeholder="Contoh: Year End Monitoring"
                    />
                  </label>
                ) : null}

                <label className="field">
                  <span className="field-label">Notes (optional)</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={feedNote}
                    onChange={(e) => setFeedNote(e.target.value)}
                    placeholder="Satu item per baris untuk bullet list — otomatis tersinkron ke Notes project"
                  />
                </label>

                <label className="field">
                  <span className="field-label">Next action</span>
                  <textarea
                    className="textarea"
                    rows={2}
                    value={feedNextAction}
                    onChange={(e) => setFeedNextAction(e.target.value)}
                    placeholder="Satu item per baris untuk bullet list — otomatis tersinkron ke Next action project"
                  />
                </label>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                    {busy ? 'Posting...' : 'Post update'}
                  </button>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                    <input type="checkbox" checked={feedBlocker} onChange={(e) => setFeedBlocker(e.target.checked)} />
                    Blocker
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, marginInlineStart: 'auto' }}>
                    Progress:
                    <input
                      className="input num"
                      type="number"
                      min={0}
                      max={100}
                      style={{ width: 68, minHeight: 28 }}
                      value={feedProgress}
                      onChange={(e) => setFeedProgress(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                    />
                    %
                  </label>
                </div>
              </form>
            ) : null}

            <div className="feed-rail">
              {detail.updates.map((upd, idx) => (
                <div key={upd.id} className="feed-entry">
                  <span
                    className={`feed-dot${upd.isBlocker ? ' feed-dot-blocker' : idx === 0 ? ' feed-dot-primary' : ''}`}
                    aria-hidden="true"
                  />
                  <div className="card" style={{ padding: '11px 14px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6, fontSize: 12 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <span className="muted num">{formatDateTimeWib(upd.createdAt)}</span>
                        <span className="badge badge-neutral">{upd.authorName}</span>
                        {upd.isBlocker ? <span className="badge badge-danger">Blocker</span> : null}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="badge badge-accent">{upd.stageLabel || STAGE_LABELS[p.stage]}</span>
                        <span className="muted num" style={{ fontSize: 11 }}>{upd.progressSnapshot}%</span>
                      </div>
                    </div>
                    {renderFeedText(upd.note)}
                    {upd.nextActionSnapshot ? (
                      <div className="feed-next-action">
                        <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>Next action:</span>
                        {renderFeedText(upd.nextActionSnapshot)}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'details' ? (
        <div className="form-stack">
          <div className="card">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
              <strong>PIC &amp; Sub-PIC</strong>
              {!p.myAssignmentRole ? (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleAssignMember(user.id, 'sub_pic')}>+ Saya Sub-PIC</button>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleAssignMember(user.id, 'pic')}>+ Saya PIC</button>
                </div>
              ) : null}
            </div>
            <div className="chip-list" style={{ marginBottom: 10 }}>
              {p.members.length === 0 ? (
                <span className="muted">Belum ada PIC / Sub-PIC.</span>
              ) : p.members.map((m) => (
                <span key={m.userId} className="member-pill">
                  <strong>{m.name}</strong>
                  <span className="muted">({m.assignmentRole === 'pic' ? 'PIC' : 'Sub-PIC'})</span>
                  {canEdit || m.userId === user.id ? (
                    <button type="button" aria-label={`Hapus ${m.name}`} onClick={() => void handleRemoveMember(m.userId)}>×</button>
                  ) : null}
                </span>
              ))}
            </div>
            {(p.pendingMembers || []).length > 0 ? (
              <div className="list-stack" style={{ marginBottom: 10 }}>
                {(p.pendingMembers || []).map((pm) => (
                  <div key={pm.userId} className="list-row" style={{ padding: '7px 10px', flexWrap: 'wrap', gap: 6 }}>
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <strong>{pm.name}</strong>{' '}
                      <span className="badge badge-warn">Menunggu Approval Leader</span>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        Sub-PIC tambahan · diajukan oleh {pm.addedByName || 'Member'}
                        {pm.approvalNote ? ` · "${pm.approvalNote}"` : ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {isLeaderOrAdmin(user) ? (
                        <>
                          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleApproveMember(pm.userId, 'approve')}>Setujui</button>
                          <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void handleApproveMember(pm.userId, 'reject')}>Tolak</button>
                        </>
                      ) : (pm.addedBy === user.id || pm.userId === user.id) ? (
                        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleRemoveMember(pm.userId)}>Batalkan</button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {canEdit ? (() => {
              const needsSubPicApproval = memberRole === 'sub_pic' && subPicNames.length >= 1 && !isLeaderOrAdmin(user);
              return (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <select className="select" style={{ maxWidth: 260 }} value={memberUserId} onChange={(e) => setMemberUserId(e.target.value)}>
                    <option value="">Tambah anggota secara manual...</option>
                    {users.filter((u) => u.isActive).map((u) => (
                      <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
                    ))}
                  </select>
                  <select className="select" style={{ width: 120 }} value={memberRole} onChange={(e) => setMemberRole(e.target.value as 'pic' | 'sub_pic')}>
                    <option value="sub_pic">Sub-PIC</option>
                    <option value="pic">PIC</option>
                  </select>
                  {needsSubPicApproval ? (
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 180 }}
                      value={memberReason}
                      onChange={(e) => setMemberReason(e.target.value)}
                      placeholder="Alasan butuh Sub-PIC tambahan (wajib approval Leader)"
                    />
                  ) : null}
                  <button type="button" className="btn btn-sm" disabled={!memberUserId || busy} onClick={() => void handleAssignMember(memberUserId, memberRole)}>
                    {needsSubPicApproval ? 'Ajukan Sub-PIC (Approval Leader)' : 'Tambahkan'}
                  </button>
                </div>
              );
            })() : null}
          </div>

          <form className="card form-stack" onSubmit={handleSaveOverview}>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Judul Project</span>
                <input className="input" required minLength={3} value={editTitle} disabled={!canEdit} onChange={(e) => setEditTitle(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">End-Customer / Client</span>
                <input className="input" required minLength={2} value={editClient} disabled={!canEdit} onChange={(e) => setEditClient(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Partner / SI</span>
                <input className="input" value={editPartner} disabled={!canEdit} onChange={(e) => setEditPartner(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Stage Standar</span>
                <select className="select" value={editStage} disabled={!canEdit} onChange={(e) => setEditStage(e.target.value as ProjectStage)}>
                  {stagesForTrack(p.track).map((s) => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Custom Stage (opsional)</span>
                <input className="input" value={editCustomStage} disabled={!canEdit} onChange={(e) => setEditCustomStage(e.target.value)} placeholder="Kosongkan untuk pakai label stage standar" />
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
                  {PRIORITIES.map((pr) => <option key={pr} value={pr}>{PRIORITY_LABELS[pr]}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Target Tanggal / BAST</span>
                <input className="input" type="date" value={editTarget} disabled={!canEdit} onChange={(e) => setEditTarget(e.target.value)} />
              </label>
              <label className="checkbox-card" style={{ alignSelf: 'end' }}>
                <input type="checkbox" checked={editNoActivity} disabled={!canEdit} onChange={(e) => setEditNoActivity(e.target.checked)} />
                No current activity (tidak dihitung beban aktif)
              </label>
            </div>

            {products.length > 0 ? (
              <div className="field">
                <span className="field-label">Produk Terkait</span>
                <div className="checkbox-grid">
                  {products.filter((pr) => pr.isActive).map((prod) => (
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
              <span className="field-label">Product Manager (PM)</span>
              <select className="select" value={editPmContactId} disabled={!canEdit} onChange={(e) => setEditPmContactId(e.target.value)}>
                <option value="">Belum ditetapkan</option>
                {contacts.filter((c) => c.roleType === 'pm' && c.isActive !== false).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}{c.productName ? ` · ${c.productName}` : ''}{c.company ? ` (${c.company})` : ''}
                  </option>
                ))}
              </select>
            </label>

            {contacts.some((c) => c.roleType !== 'pm' && c.isActive !== false) ? (
              <div className="field">
                <span className="field-label">Principal Terkait (Principal SE / Sales Principal)</span>
                <div className="checkbox-grid">
                  {contacts.filter((c) => c.roleType !== 'pm' && c.isActive !== false).map((c) => (
                    <label key={c.id} className="checkbox-card">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={editPrincipalIds.includes(c.id)}
                        onChange={() =>
                          setEditPrincipalIds((prev) =>
                            prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                          )
                        }
                      />
                      <span>
                        <strong>{c.name}</strong>{' '}
                        <span className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                          {CONTACT_ROLE_LABELS[c.roleType]}
                        </span>
                        {c.company || c.productName ? (
                          <span className="muted"> · {[c.company, c.productName].filter(Boolean).join(' / ')}</span>
                        ) : null}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            <label className="field">
              <span className="field-label">Next Action</span>
              <textarea className="textarea" rows={2} value={editNextAction} disabled={!canEdit} onChange={(e) => setEditNextAction(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Challenges / Risiko / Blocker</span>
              <textarea className="textarea" rows={2} value={editChallenges} disabled={!canEdit} onChange={(e) => setEditChallenges(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Progress: <strong className="num">{editProgress}%</strong></span>
              <input type="range" min={0} max={100} value={editProgress} disabled={!canEdit} onChange={(e) => setEditProgress(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Deskripsi / Ruang Lingkup</span>
              <textarea className="textarea" rows={3} value={editDesc} disabled={!canEdit} onChange={(e) => setEditDesc(e.target.value)} />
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

      {tab === 'documents' ? (
        <div className="form-stack">
          {canEdit ? (
            <div className="card form-stack">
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
              {uploadPercent !== null ? (
                <div>
                  <div style={{ fontSize: 12, marginBottom: 4 }}>{uploadText}</div>
                  <div className="progress-track"><div className="progress-fill" style={{ width: `${uploadPercent}%` }} /></div>
                </div>
              ) : null}
            </div>
          ) : null}

          {detail.documents.length === 0 ? (
            <div className="empty-state">Belum ada dokumen tersimpan.</div>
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
                          {doc.versionNote ? ` · ${doc.versionNote}` : ''} · diunggah oleh {doc.uploaderName} · {formatDateTimeWib(doc.createdAt)}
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
            <div className="empty-state">
              Belum ada BOM / VM Sizing quote tertaut ke project ini. Buat dari menu <strong>BOM &amp; VM Sizing</strong> lalu tautkan ke <span className="mono">{p.code}</span>.
            </div>
          ) : projectQuotes.map((q) => (
            <div key={q.id} className="card form-stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <div>
                  <strong>{q.title}</strong>{' '}
                  <span className="mono muted">{q.code}</span>{' '}
                  <span className="badge badge-neutral">v{q.versionNum}</span>{' '}
                  {q.isPrimary ? <span className="badge badge-ok">Primary</span> : null}
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    Dibuat oleh {q.creatorName || '—'} · Terakhir diubah oleh {q.updatedByName || q.creatorName || '—'}
                  </div>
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
          ))}
        </div>
      ) : null}

      {tab === 'audit' ? (
        <div className="list-stack">
          {auditLogs.length === 0 ? (
            <div className="empty-state">Belum ada riwayat perubahan tercatat untuk project ini.</div>
          ) : auditLogs.map((entry) => {
            const actionMeta = AUDIT_ACTION_LABELS[entry.action] || { label: entry.action, cls: 'badge badge-neutral' };
            return (
              <div key={entry.id} className="card" style={{ padding: '11px 14px' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7, fontSize: 12 }}>
                  <span className="muted num">{formatDateTimeWib(entry.createdAt)}</span>
                  <span className="badge badge-neutral">{entry.actorName}</span>
                  <span className={actionMeta.cls}>{actionMeta.label}</span>
                </div>
                {entry.summary ? <p style={{ margin: '6px 0 0', fontSize: 12.5 }}>{entry.summary}</p> : null}
                {entry.changes.length > 0 ? (
                  <div className="chip-list" style={{ marginTop: 7 }}>
                    {entry.changes.map((c, idx) => (
                      <span key={`${c.field}-${idx}`} className="audit-diff-pill">
                        <strong>{c.label}:</strong>{' '}
                        <span className="muted">{c.from}</span> → <span>{c.to}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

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
    </section>
  );
}
