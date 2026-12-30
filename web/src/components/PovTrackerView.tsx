import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  CRITERIA_STATUS_LABELS,
  type CriteriaStatus,
  type DemoUnit,
  formatDateTimeWib,
  formatShortDate,
  isAdmin,
  maskCustomerName,
  POV_STAGE_LABELS,
  POV_STAGES,
  type PovEngagement,
  type PovItem,
  type PovLeadBy,
  type PovStatus,
  type ProductItem,
  type Project,
  type User,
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
  povs: PovItem[];
  privacyMask: boolean;
  onRefresh: () => void;
  onOpenProject: (projectId: string) => void;
}

export function PovTrackerView({
  user,
  users,
  projects,
  products,
  demoUnits,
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

  const [selected, setSelected] = useState<PovItem | null>(null);
  const [detailTab, setDetailTab] = useState<'execution' | 'architecture'>('execution');
  const [newCriterion, setNewCriterion] = useState('');
  const [execStageSel, setExecStageSel] = useState('pre_pov');
  const [execCustomStage, setExecCustomStage] = useState('');
  const [execNote, setExecNote] = useState('');
  const [execNextAction, setExecNextAction] = useState('');
  const [archNotes, setArchNotes] = useState('');
  const [closeStatus, setCloseStatus] = useState<PovStatus>('won');
  const [closeResult, setCloseResult] = useState('');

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
        criteria: ['Validasi konektivitas & data feed', 'Deteksi ancaman / use case utama', 'Wrap-up presentasi hasil'],
      });
      setCreateOpen(false);
      setCustomerName('');
      setPartnerName('');
      setProjectId('');
      setDemoUnitId('');
      setCompetition('');
      setLicenseExpiry('');
      setNotice('PoV berhasil ditambahkan (status Demo Unit tersinkron otomatis).');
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
          <p className="page-subtitle">Pantau PoV aktif, Success Criteria, expiry lisensi (&le;14 hari masuk Alert Center), dan sinkronisasi Demo Unit.</p>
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
                <th scope="col">Produk &amp; Unit</th>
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
                    <button type="button" style={{ background: 'none', border: 'none', padding: 0, textAlign: 'start', fontWeight: 650 }} onClick={() => { setSelected(pv); setArchNotes(pv.architectureNotes); setExecStageSel(pv.customStage ? '__custom__' : pv.stage); setExecCustomStage(pv.customStage || ''); setDetailTab('execution'); }}>
                      {maskCustomerName(pv.customerName, privacyMask)}
                    </button>
                    <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>
                      <span className="mono">{pv.code}</span>
                      {pv.projectCode ? ` · ${pv.projectCode}` : ''}
                    </div>
                  </th>
                  <td data-label="Produk & Unit">
                    <div>{pv.productName || '—'} {pv.platform ? <span className="badge badge-blue">{pv.platform}</span> : null}</div>
                    {pv.demoUnitName ? <div className="muted" style={{ fontSize: 11.5 }}>Unit: {pv.demoUnitName}</div> : null}
                  </td>
                  <td data-label="PIC / Lead">
                    <div>{pv.mainPicName || '—'}</div>
                    <div className="muted" style={{ fontSize: 11.5 }}>Lead: {pv.leadBy}</div>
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
                  <button key={pv.id} type="button" className="board-card" onClick={() => { setSelected(pv); setArchNotes(pv.architectureNotes); setExecStageSel(pv.customStage ? '__custom__' : pv.stage); setExecCustomStage(pv.customStage || ''); setDetailTab('execution'); }}>
                    <strong>{maskCustomerName(pv.customerName, privacyMask)}</strong>
                    <div className="muted" style={{ fontSize: 11.5 }}>{pv.productName || '—'} · {pv.mainPicName || '—'}</div>
                    <div className="chip-list">
                      <span className="badge badge-neutral">{pv.criteriaSummary.passed}/{pv.criteriaSummary.total}</span>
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
            <label className="field"><span className="field-label">Stage Awal</span><select className="select" value={stage} onChange={(e) => setStage(e.target.value)}>{POV_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
            <label className="field"><span className="field-label">Kompetitor</span><input className="input" value={competition} onChange={(e) => setCompetition(e.target.value)} /></label>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan PoV</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(activePov)} title={activePov ? `${activePov.code} · ${maskCustomerName(activePov.customerName, privacyMask)}` : 'Detail PoV'} onClose={() => setSelected(null)} wide>
        {activePov ? (
          <div className="dialog-body form-stack">
            <div className="chip-list">
              <span className="badge badge-accent">{activePov.customStage || POV_STAGE_LABELS[activePov.stage] || activePov.stage}</span>
              <span className="badge badge-neutral">Lead: {activePov.leadBy}</span>
              {activePov.demoUnitName ? <span className="badge badge-blue">Unit: {activePov.demoUnitName}</span> : null}
              {renderExpiryBadge(activePov.daysToExpiry, activePov.licenseExpiry)}
              {activePov.projectId && activePov.projectCode ? (
                <button type="button" className="badge badge-accent" onClick={() => { setSelected(null); onOpenProject(activePov.projectId!); }}>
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
              <button type="button" role="tab" className="tab-btn" aria-selected={detailTab === 'architecture'} onClick={() => setDetailTab('architecture')}>Architecture &amp; Close PoV</button>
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
            ) : (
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
                    <strong>Tutup PoV (otomatis melepaskan Demo Unit kembali ke Ready)</strong>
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
                          void api.deletePov(activePov.id).then(() => { setSelected(null); onRefresh(); });
                        }}>Hapus PoV</button>
                      ) : <span />}
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void handlePatch(activePov.id, { status: closeStatus, resultNotes: closeResult }, 'PoV ditutup & Demo Unit dikembalikan ke Ready.')}>
                        Close PoV
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </ModalDialog>
    </section>
  );
}
