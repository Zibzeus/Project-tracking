import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  ACCESSORY_CATEGORY_LABELS,
  CRITERIA_STATUS_LABELS,
  type CriteriaStatus,
  type DemoUnit,
  formatDateTimeWib,
  formatShortDate,
  type InventoryAccessory,
  isAdmin,
  isLeaderOrAdmin,
  maskCustomerName,
  POV_STAGE_LABELS,
  POV_STAGES,
  type PovEngagement,
  type PovItem,
  type PovLeadBy,
  type PovStatus,
  type PovVaultEntry,
  type ProductItem,
  type Project,
  type User,
  VAULT_TYPE_LABELS,
  type VaultEntryType,
} from '../types';
import { IconPlus, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';
import { renderFeedText } from './ProjectWorkspaceView';

interface PovTrackerViewProps {
  user: User;
  users: User[];
  projects: Project[];
  products: ProductItem[];
  demoUnits: DemoUnit[];
  accessories: InventoryAccessory[];
  povs: PovItem[];
  privacyMask: boolean;
  onRefresh: () => void;
  onOpenProject: (projectId: string) => void;
}

const VAULT_TYPES: VaultEntryType[] = ['credential', 'license', 'ssh_cli', 'console_url', 'other'];

export function PovTrackerView({
  user,
  users,
  projects,
  products,
  demoUnits,
  accessories,
  povs,
  privacyMask,
  onRefresh,
  onOpenProject,
}: PovTrackerViewProps) {
  const [tab, setTab] = useState<'active' | 'finished'>('active');
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [search, setSearch] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [productId, setProductId] = useState('');
  const [platform, setPlatform] = useState('');
  const [stage, setStage] = useState('pre_pov');
  const [leadBy, setLeadBy] = useState<PovLeadBy>('joint');
  const [mainPicId, setMainPicId] = useState(user.id);
  const [backupPicId, setBackupPicId] = useState('');
  const [demoUnitId, setDemoUnitId] = useState('');
  const [competition, setCompetition] = useState('');
  const [licenseExpiry, setLicenseExpiry] = useState('');
  const [createAccId, setCreateAccId] = useState('');
  const [createAccQty, setCreateAccQty] = useState('1');
  const [createAccDraft, setCreateAccDraft] = useState<Array<{ accessoryId: string; qty: number }>>([]);

  const [selected, setSelected] = useState<PovItem | null>(null);
  const [detailTab, setDetailTab] = useState<'execution' | 'architecture' | 'vault'>('execution');
  const [newCriterion, setNewCriterion] = useState('');
  const [execStageSel, setExecStageSel] = useState('pre_pov');
  const [execCustomStage, setExecCustomStage] = useState('');
  const [execNote, setExecNote] = useState('');
  const [execNextAction, setExecNextAction] = useState('');
  const [archNotes, setArchNotes] = useState('');
  const [closeStatus, setCloseStatus] = useState<PovStatus>('won');
  const [closeResult, setCloseResult] = useState('');

  // Link accessories inside PoV Detail
  const [linkAccId, setLinkAccId] = useState('');
  const [linkAccQty, setLinkAccQty] = useState('1');
  const [linkAccNotes, setLinkAccNotes] = useState('');

  // Multi Backup PIC state
  const [newBackupUserId, setNewBackupUserId] = useState('');
  const [newBackupReason, setNewBackupReason] = useState('');

  // PoV Vault state
  const [vaultEntries, setVaultEntries] = useState<PovVaultEntry[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editingVaultId, setEditingVaultId] = useState<string | null>(null);
  const [vType, setVType] = useState<VaultEntryType>('credential');
  const [vLabel, setVLabel] = useState('');
  const [vHost, setVHost] = useState('');
  const [vUser, setVUser] = useState('');
  const [vSecret, setVSecret] = useState('');
  const [vShowSecretInput, setVShowSecretInput] = useState(false);
  const [vNotes, setVNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return povs.filter((pv) => {
      if (tab === 'active' && pv.status !== 'active') return false;
      if (tab === 'finished' && pv.status === 'active') return false;
      if (q && !(pv.customerName.toLowerCase().includes(q) || pv.code.toLowerCase().includes(q) || (pv.productName || '').toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [povs, tab, search]);

  const activePov = selected ? povs.find((p) => p.id === selected.id) || selected : null;

  const resetVaultForm = useCallback(() => {
    setEditingVaultId(null);
    setVType('credential');
    setVLabel('');
    setVHost('');
    setVUser('');
    setVSecret('');
    setVShowSecretInput(false);
    setVNotes('');
  }, []);

  const loadVault = useCallback(async (povId: string) => {
    setVaultLoading(true);
    setVaultError(null);
    try {
      const res = await api.listPovVault(povId);
      setVaultEntries(res.entries);
    } catch (err) {
      setVaultEntries([]);
      setVaultError(err instanceof Error ? err.message : 'Gagal memuat Vault PoV.');
    } finally {
      setVaultLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activePov || detailTab !== 'vault') return;
    if (!activePov.canAccessVault) {
      setVaultEntries([]);
      setVaultError(null);
      return;
    }
    void loadVault(activePov.id);
  }, [activePov?.id, activePov?.canAccessVault, detailTab, loadVault]);

  function openPov(pv: PovItem) {
    setSelected(pv);
    setArchNotes(pv.architectureNotes);
    setExecStageSel(pv.customStage ? '__custom__' : pv.stage);
    setExecCustomStage(pv.customStage || '');
    setDetailTab('execution');
    setVaultEntries([]);
    setVaultError(null);
    setRevealedIds({});
    setCopiedKey(null);
    setLinkAccId('');
    setLinkAccQty('1');
    setLinkAccNotes('');
    resetVaultForm();
  }

  function closeDetail() {
    setSelected(null);
    setVaultEntries([]);
    setVaultError(null);
    setRevealedIds({});
    setCopiedKey(null);
    resetVaultForm();
  }

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      setVaultError('Browser tidak mengizinkan salin otomatis ke clipboard.');
    }
  }

  function applyVaultPreset(preset: 'eh_ui' | 'eh_ssh' | 'eh_lic' | 'console') {
    setEditingVaultId(null);
    setVSecret('');
    setVShowSecretInput(true);
    if (preset === 'eh_ui') {
      setVType('credential');
      setVLabel('ExtraHop Sensor Web UI');
      setVHost('https://');
      setVUser('setup');
      setVNotes('Akses Web UI sensor EDA/ECA untuk konfigurasi awal & dashboard.');
    } else if (preset === 'eh_ssh') {
      setVType('ssh_cli');
      setVLabel('ExtraHop Sensor SSH / CLI');
      setVHost('');
      setVUser('shell');
      setVNotes('Akses CLI/SSH untuk troubleshooting interface capture & diagnostic.');
    } else if (preset === 'eh_lic') {
      setVType('license');
      setVLabel('ExtraHop Reveal(x) License Code');
      setVHost('');
      setVUser('');
      setVNotes('License key PoV ExtraHop — simpan tanggal expiry di metadata PoV.');
    } else {
      setVType('console_url');
      setVLabel('Cloud / Management Console');
      setVHost('https://');
      setVUser('');
      setVNotes('');
    }
  }

  async function handleSaveVault(event: FormEvent) {
    event.preventDefault();
    if (!activePov) return;
    setBusy(true);
    setVaultError(null);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        entryType: vType,
        label: vLabel,
        hostUrl: vHost,
        username: vUser,
        notes: vNotes,
      };
      if (!editingVaultId || vSecret !== '') {
        payload.secretValue = vSecret;
      }
      const res = editingVaultId
        ? await api.updatePovVaultEntry(activePov.id, editingVaultId, payload)
        : await api.createPovVaultEntry(activePov.id, payload);
      setVaultEntries(res.entries);
      resetVaultForm();
      setNotice(editingVaultId ? 'Item Vault diperbarui (terenkripsi PQC).' : 'Item Vault disimpan (terenkripsi PQC).');
      onRefresh();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Gagal menyimpan item Vault.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteVault(entry: PovVaultEntry) {
    if (!activePov || !window.confirm(`Hapus item Vault "${entry.label}"?`)) return;
    setBusy(true);
    setVaultError(null);
    try {
      const res = await api.deletePovVaultEntry(activePov.id, entry.id);
      setVaultEntries(res.entries);
      if (editingVaultId === entry.id) resetVaultForm();
      setNotice('Item Vault dihapus.');
      onRefresh();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Gagal menghapus item Vault.');
    } finally {
      setBusy(false);
    }
  }

  function addDraftAccessory() {
    if (!createAccId) return;
    const qty = Math.max(1, Number.parseInt(createAccQty || '1', 10) || 1);
    setCreateAccDraft((prev) => {
      const exists = prev.find((p) => p.accessoryId === createAccId);
      if (exists) return prev.map((p) => (p.accessoryId === createAccId ? { ...p, qty } : p));
      return [...prev, { accessoryId: createAccId, qty }];
    });
    setCreateAccId('');
    setCreateAccQty('1');
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createPov({
        customerName,
        partnerName,
        projectId: projectId || null,
        productId: productId || null,
        platform,
        stage,
        leadBy,
        mainPicId: mainPicId || null,
        backupPicId: backupPicId || null,
        demoUnitId: demoUnitId || null,
        competition,
        licenseExpiry: licenseExpiry || null,
        accessories: createAccDraft,
        criteria: ['Validasi konektivitas & data feed', 'Deteksi ancaman / use case utama', 'Wrap-up presentasi hasil'],
      });
      setCreateOpen(false);
      setCustomerName('');
      setPartnerName('');
      setProjectId('');
      setDemoUnitId('');
      setCompetition('');
      setLicenseExpiry('');
      setCreateAccDraft([]);
      setNotice('PoV berhasil ditambahkan (status Demo Unit & stok aksesoris tersinkron otomatis).');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat PoV.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePatch(id: string, payload: Record<string, unknown>, msg?: string) {
    setBusy(true);
    setError(null);
    try {
      await api.updatePov(id, payload);
      if (msg) setNotice(msg);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui PoV.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkAccessory(event: FormEvent) {
    event.preventDefault();
    if (!activePov || !linkAccId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.linkPovAccessory(activePov.id, {
        accessoryId: linkAccId,
        qty: Math.max(1, Number.parseInt(linkAccQty || '1', 10) || 1),
        notes: linkAccNotes,
      });
      setLinkAccId('');
      setLinkAccQty('1');
      setLinkAccNotes('');
      setNotice('Aksesoris tertaut ke PoV (stok tersedia otomatis berkurang).');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menautkan aksesoris.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlinkAccessory(linkId: string) {
    if (!activePov) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.unlinkPovAccessory(activePov.id, linkId);
      setNotice('Aksesoris dilepas & kembali ke stok ready.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal melepas aksesoris.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddBackupPic(event: FormEvent) {
    event.preventDefault();
    if (!activePov || !newBackupUserId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.addPovBackup(activePov.id, newBackupUserId, newBackupReason.trim());
      setNewBackupUserId('');
      setNewBackupReason('');
      setNotice(
        res.pendingApproval
          ? 'Pengajuan Backup PIC tambahan dikirim & menunggu approval Leader Team.'
          : 'Backup PIC berhasil ditambahkan.'
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah Backup PIC.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveBackupPic(targetUserId: string, decision: 'approve' | 'reject') {
    if (!activePov) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.approvePovBackup(activePov.id, targetUserId, decision);
      setNotice(decision === 'approve' ? 'Backup PIC tambahan disetujui & kini memiliki akses Vault.' : 'Pengajuan Backup PIC ditolak.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses approval Backup PIC.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveBackupPic(targetUserId: string) {
    if (!activePov) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.removePovBackup(activePov.id, targetUserId);
      setNotice('Backup PIC dihapus / dibatalkan.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus Backup PIC.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCriterion(event: FormEvent) {
    event.preventDefault();
    if (!activePov || !newCriterion.trim()) return;
    setBusy(true);
    try {
      await api.addPovCriteria(activePov.id, { title: newCriterion.trim() });
      setNewCriterion('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah kriteria.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogSubmit(event: FormEvent) {
    event.preventDefault();
    if (!activePov) return;
    setBusy(true);
    try {
      const isCustom = execStageSel === '__custom__';
      const res = await api.logPovUpdate(activePov.id, {
        note: execNote,
        nextAction: execNextAction,
        stage: isCustom ? activePov.stage : execStageSel,
        customStage: isCustom ? execCustomStage.trim() : '',
      });
      setExecNote('');
      setExecNextAction('');
      setNotice(res.syncedToProject ? 'Update PoV tersimpan & disinkronkan ke timeline Project.' : 'Update PoV tersimpan.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan update PoV.');
    } finally {
      setBusy(false);
    }
  }

  function renderExpiryBadge(days: number | null, expiry: string | null) {
    if (!expiry) return <span className="muted">—</span>;
    if (days !== null && days < 0) return <span className="badge badge-danger">Expired {Math.abs(days)}d</span>;
    if (days !== null && days <= 14) return <span className="badge badge-warn">{days}d lagi</span>;
    return <span className="badge badge-neutral">{formatShortDate(expiry)}</span>;
  }

  return (
    <section aria-label="PoV Tracker">
      <div className="page-header">
        <div>
          <h1 className="page-title">PoV Tracker</h1>
          <p className="page-subtitle">Pantau PoV aktif, Success Criteria, Vault kredensial (PQC), Demo Unit, dan aksesoris tertaut.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setError(null); setCreateOpen(true); }}>
          <IconPlus size={15} />
          New PoV
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="tablist" role="tablist">
        <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'active'} onClick={() => setTab('active')}>
          Active ({povs.filter((p) => p.status === 'active').length})
        </button>
        <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'finished'} onClick={() => setTab('finished')}>
          Finished ({povs.filter((p) => p.status !== 'active').length})
        </button>
      </div>

      <div className="toolbar">
        <input
          type="search"
          className="input"
          style={{ maxWidth: 260 }}
          placeholder="Cari customer, kode PoV, produk..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 4 }}>
          <button type="button" className={viewMode === 'table' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('table')}>Table</button>
          <button type="button" className={viewMode === 'kanban' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('kanban')}>Kanban</button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">Belum ada PoV pada tab ini.</div>
      ) : viewMode === 'table' ? (
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel PoV">
          <table className="data-table responsive-table">
            <thead>
              <tr>
                <th scope="col">Customer</th>
                <th scope="col">Produk &amp; Hardware</th>
                <th scope="col">PIC / Lead</th>
                <th scope="col">Stage</th>
                <th scope="col">Criteria</th>
                <th scope="col">{tab === 'active' ? 'License Expiry' : 'Result'}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((pv) => (
                <tr key={pv.id}>
                  <th scope="row">
                    <button type="button" style={{ background: 'none', border: 'none', padding: 0, textAlign: 'start', fontWeight: 650 }} onClick={() => openPov(pv)}>
                      {maskCustomerName(pv.customerName, privacyMask)}
                    </button>
                    <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>
                      <span className="mono">{pv.code}</span>
                      {pv.projectCode ? ` · ${pv.projectCode}` : ''}
                    </div>
                  </th>
                  <td data-label="Produk & Hardware">
                    <div>{pv.productName || '—'} {pv.platform ? <span className="badge badge-blue">{pv.platform}</span> : null}</div>
                    <div className="chip-list" style={{ marginTop: 3 }}>
                      {pv.demoUnitName ? <span className="badge badge-neutral">Unit: {pv.demoUnitName}</span> : null}
                      {(pv.accessories?.length || 0) > 0 ? (
                        <span className="badge badge-neutral">{pv.accessories!.reduce((s, a) => s + a.qty, 0)} aksesoris</span>
                      ) : null}
                      {(pv.vaultCount || 0) > 0 ? (
                        <span className="badge badge-ok">Vault: {pv.vaultCount}</span>
                      ) : null}
                    </div>
                  </td>
                  <td data-label="PIC / Lead">
                    <div>{pv.mainPicName || '—'}</div>
                    {(pv.backupPics || []).length > 0 ? (
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        Backup: {(pv.backupPics || []).map((b) => b.name).join(', ')}
                      </div>
                    ) : null}
                    {(pv.pendingBackupPics || []).length > 0 ? (
                      <span className="badge badge-warn" style={{ marginTop: 2 }}>
                        +{(pv.pendingBackupPics || []).length} pending approval
                      </span>
                    ) : null}
                    <div className="muted" style={{ fontSize: 11 }}>Lead: {pv.leadBy}</div>
                  </td>
                  <td data-label="Stage">
                    <select className="select select-inline" value={pv.stage} disabled={busy} onChange={(e) => void handlePatch(pv.id, { stage: e.target.value })}>
                      {POV_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </td>
                  <td data-label="Criteria" className="num">
                    <span className="badge badge-neutral">{pv.criteriaSummary.passed}/{pv.criteriaSummary.total} Passed</span>
                  </td>
                  <td data-label={tab === 'active' ? 'Expiry' : 'Result'}>
                    {tab === 'active' ? renderExpiryBadge(pv.daysToExpiry, pv.licenseExpiry) : (
                      <span className={pv.status === 'won' ? 'badge badge-ok' : 'badge badge-danger'}>{pv.status}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="board-grid" style={{ gridTemplateColumns: `repeat(${POV_STAGES.length}, minmax(210px, 1fr))` }}>
          {POV_STAGES.map((st) => {
            const col = filtered.filter((p) => p.stage === st.key);
            return (
              <div key={st.key} className="board-col">
                <div className="board-col-head"><span>{st.label}</span><span className="badge badge-neutral">{col.length}</span></div>
                {col.map((pv) => (
                  <button key={pv.id} type="button" className="board-card" onClick={() => openPov(pv)}>
                    <strong>{maskCustomerName(pv.customerName, privacyMask)}</strong>
                    <div className="muted" style={{ fontSize: 11.5 }}>{pv.productName || '—'} · {pv.mainPicName || '—'}</div>
                    <div className="chip-list">
                      <span className="badge badge-neutral">{pv.criteriaSummary.passed}/{pv.criteriaSummary.total}</span>
                      {(pv.accessories?.length || 0) > 0 ? (
                        <span className="badge badge-blue">{pv.accessories!.reduce((s, a) => s + a.qty, 0)} aksesoris</span>
                      ) : null}
                      {renderExpiryBadge(pv.daysToExpiry, pv.licenseExpiry)}
                    </div>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      <ModalDialog open={createOpen} title="Buat PoV Baru" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate}>
          <div className="dialog-body form-stack">
            <div className="form-grid">
              <label className="field"><span className="field-label">Customer</span><input className="input" required value={customerName} onChange={(e) => setCustomerName(e.target.value)} /></label>
              <label className="field"><span className="field-label">Partner</span><input className="input" value={partnerName} onChange={(e) => setPartnerName(e.target.value)} /></label>
              <label className="field">
                <span className="field-label">Tautkan Opportunity</span>
                <select className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">Tidak ditautkan</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.clientName}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Produk</span>
                <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">Pilih produk...</option>
                  {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
              <label className="field"><span className="field-label">Platform / Tier</span><input className="input" value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="Mis. Reveal(x) 360 / Falcon XDR" /></label>
              <label className="field">
                <span className="field-label">Demo Unit (opsional, auto On PoV)</span>
                <select className="select" value={demoUnitId} onChange={(e) => setDemoUnitId(e.target.value)}>
                  <option value="">Tanpa hardware pool</option>
                  {demoUnits.filter((u) => u.status === 'ready' || u.status === 'booked').map((u) => (
                    <option key={u.id} value={u.id}>{u.name} ({u.serialNumber}) — {u.status}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Main PIC</span>
                <select className="select" value={mainPicId} onChange={(e) => setMainPicId(e.target.value)}>
                  {users.filter((u) => u.isActive).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Backup PIC</span>
                <select className="select" value={backupPicId} onChange={(e) => setBackupPicId(e.target.value)}>
                  <option value="">Tidak ada</option>
                  {users.filter((u) => u.isActive).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Lead By</span>
                <select className="select" value={leadBy} onChange={(e) => setLeadBy(e.target.value as PovLeadBy)}>
                  <option value="joint">Joint</option><option value="disti">Disti (Virtus)</option><option value="vendor">Vendor</option>
                </select>
              </label>
              <label className="field"><span className="field-label">License Expiry</span><input className="input" type="date" value={licenseExpiry} onChange={(e) => setLicenseExpiry(e.target.value)} /></label>
            </div>

            {accessories.length > 0 ? (
              <div className="card" style={{ padding: 10 }}>
                <div className="field-label" style={{ marginBottom: 6 }}>Aksesoris &amp; Kabel (opsional)</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <select className="select" style={{ flex: 1, minWidth: 180 }} value={createAccId} onChange={(e) => setCreateAccId(e.target.value)}>
                    <option value="">Pilih SFP / Kabel / TAP...</option>
                    {accessories.filter((a) => a.availableQty > 0).map((a) => (
                      <option key={a.id} value={a.id}>{a.name} (tersedia {a.availableQty})</option>
                    ))}
                  </select>
                  <input className="input num" style={{ width: 70 }} type="number" min={1} value={createAccQty} onChange={(e) => setCreateAccQty(e.target.value)} aria-label="Jumlah aksesoris" />
                  <button type="button" className="btn btn-sm" onClick={addDraftAccessory}>+ Tambah</button>
                </div>
                {createAccDraft.length > 0 ? (
                  <div className="chip-list" style={{ marginTop: 8 }}>
                    {createAccDraft.map((d) => {
                      const info = accessories.find((a) => a.id === d.accessoryId);
                      return (
                        <button key={d.accessoryId} type="button" className="badge badge-blue" onClick={() => setCreateAccDraft((prev) => prev.filter((x) => x.accessoryId !== d.accessoryId))}>
                          {info?.name || d.accessoryId} ×{d.qty} ✕
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            <label className="field"><span className="field-label">Stage Awal</span><select className="select" value={stage} onChange={(e) => setStage(e.target.value)}>{POV_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
            <label className="field"><span className="field-label">Kompetitor</span><input className="input" value={competition} onChange={(e) => setCompetition(e.target.value)} /></label>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan PoV</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(activePov)} title={activePov ? `${activePov.code} · ${maskCustomerName(activePov.customerName, privacyMask)}` : 'Detail PoV'} onClose={closeDetail} wide>
        {activePov ? (
          <div className="dialog-body form-stack">
            <div className="chip-list">
              <span className="badge badge-accent">{activePov.customStage || POV_STAGE_LABELS[activePov.stage] || activePov.stage}</span>
              <span className="badge badge-neutral">Lead: {activePov.leadBy}</span>
              {activePov.demoUnitName ? <span className="badge badge-blue">Unit: {activePov.demoUnitName}</span> : null}
              {(activePov.accessories?.length || 0) > 0 ? (
                <span className="badge badge-blue">Aksesoris: {activePov.accessories!.reduce((s, a) => s + a.qty, 0)} unit</span>
              ) : null}
              {renderExpiryBadge(activePov.daysToExpiry, activePov.licenseExpiry)}
              {activePov.projectId && activePov.projectCode ? (
                <button type="button" className="badge badge-accent" onClick={() => { closeDetail(); onOpenProject(activePov.projectId!); }}>
                  Buka {activePov.projectCode}
                </button>
              ) : null}
            </div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              Dibuat oleh: {activePov.createdByName || '—'} · Terakhir diubah oleh: {activePov.updatedByName || activePov.createdByName || '—'}
              {activePov.updatedAt ? ` · ${formatDateTimeWib(activePov.updatedAt)}` : ''}
            </div>

            <div className="tablist" role="tablist">
              <button type="button" role="tab" className="tab-btn" aria-selected={detailTab === 'execution'} onClick={() => setDetailTab('execution')}>Execution &amp; Success Criteria</button>
              <button type="button" role="tab" className="tab-btn" aria-selected={detailTab === 'architecture'} onClick={() => setDetailTab('architecture')}>Hardware, Aksesoris &amp; Arsitektur</button>
              <button type="button" role="tab" className="tab-btn" aria-selected={detailTab === 'vault'} onClick={() => setDetailTab('vault')}>
                Vault (PQC) {(activePov.vaultCount || 0) > 0 ? `(${activePov.vaultCount})` : ''}
              </button>
            </div>

            {detailTab === 'execution' ? (
              <div className="execution-split">
                <div className="card" style={{ padding: 12, alignSelf: 'start' }}>
                  <strong>Success Criteria ({activePov.criteriaSummary.passed}/{activePov.criteriaSummary.total} Passed)</strong>
                  <div className="list-stack" style={{ marginTop: 8 }}>
                    {activePov.criteria.length === 0 ? (
                      <div className="empty-state" style={{ padding: '18px 10px' }}>Belum ada kriteria sukses.</div>
                    ) : activePov.criteria.map((c) => (
                      <div key={c.id} className="list-row" style={{ padding: '7px 10px' }}>
                        <span style={{ flex: 1 }}>{c.title}</span>
                        <select
                          className="select select-inline"
                          value={c.status}
                          onChange={(e) => {
                            void api.updatePovCriteria(activePov.id, c.id, { status: e.target.value as CriteriaStatus }).then(onRefresh);
                          }}
                        >
                          {(['in_progress', 'passed', 'failed', 'blocked'] as CriteriaStatus[]).map((st) => (
                            <option key={st} value={st}>{CRITERIA_STATUS_LABELS[st]}</option>
                          ))}
                        </select>
                        <button type="button" className="btn btn-icon btn-danger" aria-label="Hapus kriteria" onClick={() => { void api.deletePovCriteria(activePov.id, c.id).then(onRefresh); }}>
                          <IconTrash size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <form style={{ display: 'flex', gap: 6, marginTop: 8 }} onSubmit={handleAddCriterion}>
                    <input className="input" value={newCriterion} onChange={(e) => setNewCriterion(e.target.value)} placeholder="Tambah kriteria sukses..." />
                    <button type="submit" className="btn btn-sm" disabled={busy}>Tambah</button>
                  </form>
                </div>

                <div>
                  <form className="card form-stack" style={{ padding: 12, marginBottom: 14 }} onSubmit={handleLogSubmit}>
                    <strong>Chronological feed {activePov.projectCode ? `(sync ke ${activePov.projectCode})` : ''}</strong>
                    <label className="field">
                      <span className="field-label">Stage</span>
                      <select className="select" value={execStageSel} onChange={(e) => setExecStageSel(e.target.value)}>
                        {POV_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                        <option value="__custom__">+ Custom stage...</option>
                      </select>
                    </label>
                    {execStageSel === '__custom__' ? (
                      <label className="field">
                        <span className="field-label">Custom stage</span>
                        <input className="input" value={execCustomStage} onChange={(e) => setExecCustomStage(e.target.value)} placeholder="Contoh: Year End Monitoring" />
                      </label>
                    ) : null}
                    <textarea className="textarea" rows={3} value={execNote} onChange={(e) => setExecNote(e.target.value)} placeholder="Satu item per baris untuk bullet list..." />
                    <textarea className="textarea" rows={2} value={execNextAction} onChange={(e) => setExecNextAction(e.target.value)} placeholder="Next action (opsional, satu item per baris)..." />
                    <div><button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Post update</button></div>
                  </form>

                  <div className="feed-rail">
                    {(activePov.logs || []).length === 0 ? (
                      <div className="empty-state" style={{ padding: '16px 10px' }}>Belum ada log feed pada PoV ini.</div>
                    ) : (activePov.logs || []).map((lg, idx) => (
                      <div key={lg.id} className="feed-entry">
                        <span className={`feed-dot${idx === 0 ? ' feed-dot-primary' : ''}`} aria-hidden="true" />
                        <div className="card" style={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, fontSize: 11.5 }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                              <span className="muted num">{formatDateTimeWib(lg.createdAt)}</span>
                              <span className="badge badge-neutral">{lg.authorName}</span>
                            </div>
                            <span className="badge badge-accent">{lg.stageLabel}</span>
                          </div>
                          {renderFeedText(lg.note)}
                          {lg.nextAction ? (
                            <div className="feed-next-action">
                              <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>Next action:</span>
                              {renderFeedText(lg.nextAction)}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : detailTab === 'architecture' ? (
              <div className="form-stack">
                <div className="form-grid">
                  <label className="field">
                    <span className="field-label">Engagement</span>
                    <select className="select" value={activePov.engagement} onChange={(e) => void handlePatch(activePov.id, { engagement: e.target.value as PovEngagement })}>
                      <option value="high">High / Active</option>
                      <option value="waiting_customer">Waiting on Customer</option>
                      <option value="low_at_risk">Low / At Risk</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Demo Unit Assigned</span>
                    <select className="select" value={activePov.demoUnitId || ''} onChange={(e) => void handlePatch(activePov.id, { demoUnitId: e.target.value || null }, 'Demo unit diperbarui.')}>
                      <option value="">Tanpa Demo Unit</option>
                      {demoUnits.filter((u) => u.status === 'ready' || u.status === 'booked' || u.id === activePov.demoUnitId).map((u) => (
                        <option key={u.id} value={u.id}>{u.name} ({u.serialNumber})</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="card form-stack" style={{ padding: 12 }}>
                  <strong>Tim PIC &amp; Backup PIC PoV</strong>
                  <div className="chip-list">
                    <span className="member-pill">
                      <strong>{activePov.mainPicName || '—'}</strong>
                      <span className="muted">(Main PIC)</span>
                    </span>
                    {(activePov.backupPics || []).map((b) => (
                      <span key={b.userId} className="member-pill">
                        <strong>{b.name}</strong>
                        <span className="muted">(Backup PIC)</span>
                        {(isLeaderOrAdmin(user) || activePov.mainPicId === user.id || b.userId === user.id) ? (
                          <button type="button" aria-label={`Hapus Backup PIC ${b.name}`} onClick={() => void handleRemoveBackupPic(b.userId)}>×</button>
                        ) : null}
                      </span>
                    ))}
                  </div>
                  {(activePov.pendingBackupPics || []).length > 0 ? (
                    <div className="list-stack">
                      {(activePov.pendingBackupPics || []).map((pb) => (
                        <div key={pb.userId} className="list-row" style={{ padding: '7px 10px', flexWrap: 'wrap', gap: 6 }}>
                          <div style={{ flex: 1, minWidth: 180 }}>
                            <strong>{pb.name}</strong>{' '}
                            <span className="badge badge-warn">Menunggu Approval Leader</span>
                            <div className="muted" style={{ fontSize: 11.5 }}>
                              Diajukan oleh {pb.requestedByName || 'Member'}
                              {pb.approvalNote ? ` · "${pb.approvalNote}"` : ''}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {isLeaderOrAdmin(user) ? (
                              <>
                                <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleApproveBackupPic(pb.userId, 'approve')}>Setujui</button>
                                <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void handleApproveBackupPic(pb.userId, 'reject')}>Tolak</button>
                              </>
                            ) : (pb.requestedBy === user.id || pb.userId === user.id) ? (
                              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleRemoveBackupPic(pb.userId)}>Batalkan</button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {(() => {
                    const needsBackupApproval = (activePov.backupPics || []).length >= 1 && !isLeaderOrAdmin(user);
                    return (
                      <form style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }} onSubmit={handleAddBackupPic}>
                        <select className="select" style={{ flex: 1, minWidth: 180 }} value={newBackupUserId} onChange={(e) => setNewBackupUserId(e.target.value)} required>
                          <option value="">Tambah Backup PIC...</option>
                          {users.filter((u) => u.isActive && u.id !== activePov.mainPicId && !(activePov.backupPics || []).some((b) => b.userId === u.id)).map((u) => (
                            <option key={u.id} value={u.id}>{u.name}</option>
                          ))}
                        </select>
                        {needsBackupApproval ? (
                          <input
                            className="input"
                            style={{ flex: 1, minWidth: 180 }}
                            value={newBackupReason}
                            onChange={(e) => setNewBackupReason(e.target.value)}
                            placeholder="Alasan butuh Backup PIC ke-2 dst."
                          />
                        ) : null}
                        <button type="submit" className="btn btn-sm" disabled={busy || !newBackupUserId}>
                          {needsBackupApproval ? 'Ajukan Backup (Approval Leader)' : 'Tambah Backup PIC'}
                        </button>
                      </form>
                    );
                  })()}
                </div>

                <div className="card form-stack" style={{ padding: 12 }}>
                  <strong>Aksesoris &amp; Kabel Tertaut ({(activePov.accessories || []).reduce((s, a) => s + a.qty, 0)} unit)</strong>
                  <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                    Tautkan SFP+, kabel fiber, TAP, console, atau power cord yang dibawa ke PoV ini. Saat PoV ditutup, seluruh stok otomatis kembali ready.
                  </p>
                  <div className="list-stack">
                    {(activePov.accessories || []).length === 0 ? (
                      <div className="muted" style={{ fontSize: 12.5 }}>Belum ada aksesoris tertaut pada PoV ini.</div>
                    ) : (activePov.accessories || []).map((a) => (
                      <div key={a.id} className="list-row" style={{ padding: '7px 10px' }}>
                        <div style={{ flex: 1 }}>
                          <strong>{a.name}</strong>{' '}
                          <span className="badge badge-neutral">{ACCESSORY_CATEGORY_LABELS[a.category]}</span>{' '}
                          <span className="badge badge-blue">{a.qty}×</span>
                          {a.spec || a.notes ? (
                            <div className="muted" style={{ fontSize: 11.5 }}>{[a.spec, a.notes].filter(Boolean).join(' · ')}</div>
                          ) : null}
                        </div>
                        <button type="button" className="btn btn-icon btn-danger" aria-label={`Lepas ${a.name}`} disabled={busy} onClick={() => void handleUnlinkAccessory(a.id)}>
                          <IconTrash size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <form style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }} onSubmit={handleLinkAccessory}>
                    <select className="select" style={{ flex: 2, minWidth: 190 }} value={linkAccId} onChange={(e) => setLinkAccId(e.target.value)} required>
                      <option value="">Pilih aksesoris dari inventaris...</option>
                      {accessories.map((a) => (
                        <option key={a.id} value={a.id} disabled={a.availableQty <= 0 && activePov.status === 'active'}>
                          {a.name} — {ACCESSORY_CATEGORY_LABELS[a.category]} (tersedia {a.availableQty}/{a.totalQty})
                        </option>
                      ))}
                    </select>
                    <input className="input num" style={{ width: 68 }} type="number" min={1} value={linkAccQty} onChange={(e) => setLinkAccQty(e.target.value)} aria-label="Qty aksesoris" />
                    <input className="input" style={{ flex: 1, minWidth: 120 }} value={linkAccNotes} onChange={(e) => setLinkAccNotes(e.target.value)} placeholder="Catatan (opsional)" />
                    <button type="submit" className="btn btn-sm" disabled={busy || !linkAccId}>Tautkan</button>
                  </form>
                </div>

                <label className="field">
                  <span className="field-label">Catatan Arsitektur / TAP / SPAN / Sensor</span>
                  <textarea className="textarea" value={archNotes} onChange={(e) => setArchNotes(e.target.value)} />
                </label>
                <div>
                  <button type="button" className="btn btn-sm" onClick={() => void handlePatch(activePov.id, { architectureNotes: archNotes }, 'Arsitektur tersimpan.')}>
                    Simpan Catatan Arsitektur
                  </button>
                </div>

                {activePov.status === 'active' ? (
                  <div className="card form-stack" style={{ padding: 12 }}>
                    <strong>Tutup PoV (otomatis melepaskan Demo Unit &amp; aksesoris kembali ke Ready)</strong>
                    <div className="form-grid">
                      <select className="select" value={closeStatus} onChange={(e) => setCloseStatus(e.target.value as PovStatus)}>
                        <option value="won">Won (Berhasil)</option>
                        <option value="lost">Lost</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      <input className="input" value={closeResult} onChange={(e) => setCloseResult(e.target.value)} placeholder="Lesson learned / hasil akhir..." />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      {isAdmin(user) ? (
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => {
                          if (!window.confirm('Hapus PoV ini?')) return;
                          void api.deletePov(activePov.id).then(() => { closeDetail(); onRefresh(); });
                        }}>Hapus PoV</button>
                      ) : <span />}
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void handlePatch(activePov.id, { status: closeStatus, resultNotes: closeResult }, 'PoV ditutup; Demo Unit & aksesoris dikembalikan ke stok ready.')}>
                        Close PoV
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="form-stack">
                {!activePov.canAccessVault ? (
                  <div className="banner banner-warn">
                    Vault terkunci. Hanya <strong>Main PIC</strong>, <strong>Backup PIC</strong> PoV ini, <strong>Leader Team</strong>, atau <strong>Administrator</strong> yang dapat melihat dan mengelola kredensial sensor serta license code.
                  </div>
                ) : (
                  <>
                    <div className="banner banner-ok" style={{ fontSize: 12.5 }}>
                      Seluruh username, password, license code, dan catatan di Vault ini dienkripsi <strong>Post-Quantum (ML-KEM-1024 + AES-256-GCM)</strong> dan <strong>terisolasi penuh</strong> dari AI Advisor.
                    </div>

                    {vaultError ? <div className="banner banner-error" role="alert">{vaultError}</div> : null}

                    <form className="card form-stack" style={{ padding: 12 }} onSubmit={handleSaveVault}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong>{editingVaultId ? 'Edit Item Vault' : 'Tambah Kredensial / License'}</strong>
                        <div className="chip-list">
                          <button type="button" className="pill-btn" onClick={() => applyVaultPreset('eh_ui')}>+ ExtraHop Sensor UI</button>
                          <button type="button" className="pill-btn" onClick={() => applyVaultPreset('eh_ssh')}>+ Sensor SSH / CLI</button>
                          <button type="button" className="pill-btn" onClick={() => applyVaultPreset('eh_lic')}>+ License Code</button>
                          <button type="button" className="pill-btn" onClick={() => applyVaultPreset('console')}>+ Cloud Console</button>
                        </div>
                      </div>
                      <div className="form-grid">
                        <label className="field">
                          <span className="field-label">Tipe</span>
                          <select className="select" value={vType} onChange={(e) => setVType(e.target.value as VaultEntryType)}>
                            {VAULT_TYPES.map((t) => <option key={t} value={t}>{VAULT_TYPE_LABELS[t]}</option>)}
                          </select>
                        </label>
                        <label className="field">
                          <span className="field-label">Label</span>
                          <input className="input" required minLength={2} value={vLabel} onChange={(e) => setVLabel(e.target.value)} placeholder="Contoh: EDA 1200v Web UI" />
                        </label>
                        <label className="field">
                          <span className="field-label">Host / IP / URL (opsional)</span>
                          <input className="input mono" value={vHost} onChange={(e) => setVHost(e.target.value)} placeholder="https://10.10.20.5" />
                        </label>
                        <label className="field">
                          <span className="field-label">Username (opsional)</span>
                          <input className="input mono" value={vUser} onChange={(e) => setVUser(e.target.value)} placeholder="setup / admin / shell" autoComplete="off" />
                        </label>
                      </div>
                      <label className="field">
                        <span className="field-label">
                          {vType === 'license' ? 'License Code' : 'Password / Secret / Key'}
                          {editingVaultId ? ' (kosongkan jika tidak mengubah)' : ''}
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            className="input mono"
                            type={vShowSecretInput ? 'text' : 'password'}
                            value={vSecret}
                            onChange={(e) => setVSecret(e.target.value)}
                            placeholder={editingVaultId ? 'Biarkan kosong untuk mempertahankan nilai lama' : 'Masukkan password atau license code'}
                            autoComplete="new-password"
                          />
                          <button type="button" className="btn btn-sm" aria-pressed={vShowSecretInput} onClick={() => setVShowSecretInput((v) => !v)}>
                            {vShowSecretInput ? 'Sembunyikan' : 'Lihat'}
                          </button>
                        </div>
                      </label>
                      <label className="field">
                        <span className="field-label">Catatan (opsional, terenkripsi PQC)</span>
                        <textarea className="textarea" rows={2} value={vNotes} onChange={(e) => setVNotes(e.target.value)} placeholder="Catatan port, VLAN, expire, atau info lab..." />
                      </label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                          {editingVaultId ? 'Simpan Perubahan' : 'Simpan ke Vault'}
                        </button>
                        {editingVaultId ? (
                          <button type="button" className="btn btn-sm" onClick={resetVaultForm}>Batal Edit</button>
                        ) : null}
                      </div>
                    </form>

                    {vaultLoading ? (
                      <p className="muted">Mendekripsi Vault PoV...</p>
                    ) : vaultEntries.length === 0 ? (
                      <div className="empty-state" style={{ padding: '18px 12px' }}>
                        Belum ada kredensial atau license code tersimpan di Vault PoV ini.
                      </div>
                    ) : (
                      <div className="list-stack">
                        {vaultEntries.map((entry) => {
                          const revealed = Boolean(revealedIds[entry.id]);
                          return (
                            <div key={entry.id} className="card form-stack" style={{ padding: 12 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                                  <strong>{entry.label}</strong>
                                  <span className="badge badge-blue">{VAULT_TYPE_LABELS[entry.entryType]}</span>
                                </div>
                                <div style={{ display: 'flex', gap: 6 }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => {
                                      setEditingVaultId(entry.id);
                                      setVType(entry.entryType);
                                      setVLabel(entry.label);
                                      setVHost(entry.hostUrl);
                                      setVUser(entry.username);
                                      setVSecret('');
                                      setVShowSecretInput(false);
                                      setVNotes(entry.notes);
                                    }}
                                  >
                                    Edit
                                  </button>
                                  <button type="button" className="btn btn-icon btn-danger" aria-label={`Hapus ${entry.label}`} disabled={busy} onClick={() => void handleDeleteVault(entry)}>
                                    <IconTrash size={14} />
                                  </button>
                                </div>
                              </div>

                              <div className="form-grid" style={{ gap: 8 }}>
                                {entry.hostUrl ? (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12.5 }}>
                                    <span className="muted">Host:</span>
                                    <span className="mono">{entry.hostUrl}</span>
                                    <button type="button" className="btn btn-sm" onClick={() => void handleCopy(`host-${entry.id}`, entry.hostUrl)}>
                                      {copiedKey === `host-${entry.id}` ? 'Tersalin' : 'Salin'}
                                    </button>
                                  </div>
                                ) : null}
                                {entry.username ? (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12.5 }}>
                                    <span className="muted">User:</span>
                                    <span className="mono">{entry.username}</span>
                                    <button type="button" className="btn btn-sm" onClick={() => void handleCopy(`user-${entry.id}`, entry.username)}>
                                      {copiedKey === `user-${entry.id}` ? 'Tersalin' : 'Salin'}
                                    </button>
                                  </div>
                                ) : null}
                              </div>

                              {entry.secretValue ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12.5 }}>
                                  <span className="muted">{entry.entryType === 'license' ? 'License:' : 'Secret:'}</span>
                                  <span className="mono" style={{ wordBreak: 'break-all' }}>
                                    {revealed ? entry.secretValue : '••••••••••••'}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    aria-pressed={revealed}
                                    onClick={() => setRevealedIds((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))}
                                  >
                                    {revealed ? 'Sembunyikan' : 'Tampilkan'}
                                  </button>
                                  <button type="button" className="btn btn-sm" onClick={() => void handleCopy(`sec-${entry.id}`, entry.secretValue)}>
                                    {copiedKey === `sec-${entry.id}` ? 'Tersalin' : 'Salin'}
                                  </button>
                                </div>
                              ) : null}

                              {entry.notes ? (
                                <div className="muted" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{entry.notes}</div>
                              ) : null}
                              <div className="meta-stamp">
                                Dibuat: {entry.createdByName || '—'} · Diubah: {entry.updatedByName || entry.createdByName || '—'} · {formatDateTimeWib(entry.updatedAt)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ) : null}
      </ModalDialog>
    </section>
  );
}
