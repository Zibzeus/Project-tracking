import { useMemo, useState } from 'react';
import { api } from '../api';
import {
  canEditProjectClient,
  maskCustomerName,
  PRESALES_STAGES,
  type ProductItem,
  type Project,
  type ProjectStage,
  STAGE_LABELS,
  type StakeholderContact,
  type User,
} from '../types';
import { IconArrowRight, IconCheck, IconPlus, IconZap } from './Icons';

interface PresalesDashboardViewProps {
  user: User;
  projects: Project[];
  products: ProductItem[];
  contacts: StakeholderContact[];
  privacyMask: boolean;
  quickUpdateMode: boolean;
  onQuickUpdateModeChange: (next: boolean) => void;
  onOpenProject: (projectId: string) => void;
  onCreateOpportunity: () => void;
  onRefresh: () => void;
}

const KANBAN_STAGES: ProjectStage[] = ['discovery', 'demo_sizing', 'pov_proposal', 'rfp_negotiation', 'won_handover'];

export function PresalesDashboardView({
  user,
  projects,
  products,
  contacts,
  privacyMask,
  quickUpdateMode,
  onQuickUpdateModeChange,
  onOpenProject,
  onCreateOpportunity,
  onRefresh,
}: PresalesDashboardViewProps) {
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [statusTab, setStatusTab] = useState<'ongoing' | 'won' | 'lost' | 'all'>('ongoing');
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [showStageTable, setShowStageTable] = useState(false);
  const [search, setSearch] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [pmFilter, setPmFilter] = useState('');
  const [filterUnassigned, setFilterUnassigned] = useState(false);
  const [filterNoActivity, setFilterNoActivity] = useState(false);
  const [filterStale, setFilterStale] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const presalesAll = useMemo(() => projects.filter((p) => p.track === 'presales'), [projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return presalesAll.filter((p) => {
      if (scope === 'mine' && !p.myAssignmentRole) return false;
      if (statusTab === 'ongoing' && (p.stage === 'won_handover' || p.stage === 'lost_dropped' || p.status === 'done' || p.status === 'cancelled')) return false;
      if (statusTab === 'won' && p.stage !== 'won_handover') return false;
      if (statusTab === 'lost' && p.stage !== 'lost_dropped' && p.status !== 'cancelled') return false;
      if (productFilter && !p.products.some((pr) => pr.id === productFilter)) return false;
      if (pmFilter && p.pmContactId !== pmFilter) return false;
      if (filterUnassigned && p.members.length > 0) return false;
      if (filterNoActivity && !p.noCurrentActivity) return false;
      if (filterStale && p.daysIdle <= 7) return false;
      if (q && !(
        p.title.toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        p.partnerName.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q)
      )) return false;
      return true;
    });
  }, [presalesAll, scope, statusTab, productFilter, pmFilter, filterUnassigned, filterNoActivity, filterStale, search]);

  const ongoingAll = presalesAll.filter((p) => p.stage !== 'lost_dropped' && p.status !== 'done' && p.status !== 'cancelled');
  const activeOngoing = filtered.filter((p) => !p.noCurrentActivity);
  const noActivityRows = filtered.filter((p) => p.noCurrentActivity);

  const stageCounts = KANBAN_STAGES.map((stage) => ({
    stage,
    active: ongoingAll.filter((p) => p.stage === stage && !p.noCurrentActivity).length,
    idle: ongoingAll.filter((p) => p.stage === stage && p.noCurrentActivity).length,
  }));
  const maxStageCount = Math.max(1, ...stageCounts.map((s) => s.active + s.idle));

  const todayIso = new Date().toISOString().slice(0, 10);
  const updatedTodayCount = presalesAll.filter((p) => p.lastActivityAt.slice(0, 10) === todayIso).length;

  async function handleInlinePatch(projectId: string, patch: Record<string, unknown>, msg?: string) {
    setBusyId(projectId);
    setError(null);
    setNotice(null);
    try {
      await api.updateProject(projectId, patch);
      if (msg) setNotice(msg);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui opportunity.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleNoChange(projectId: string) {
    setBusyId(projectId);
    setError(null);
    try {
      await api.touchProject(projectId);
      setNotice('Status idle di-reset (No change).');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat check.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleHandover(project: Project) {
    if (!window.confirm(`Handover "${project.title}" ke Dashboard Post-Sales? Histori dan dokumen lokal tetap terbawa otomatis.`)) {
      return;
    }
    setBusyId(project.id);
    setError(null);
    try {
      await api.handoverProject(project.id, { note: 'Handover dari Dashboard Presales.' });
      setNotice(`"${project.title}" berhasil dipindahkan ke Post-Sales (Kickoff / Handover).`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal melakukan handover.');
    } finally {
      setBusyId(null);
    }
  }

  function renderTable(rows: Project[], label: string) {
    return (
      <div className="table-wrapper" tabIndex={0} role="region" aria-label={label}>
        <table className="data-table responsive-table">
          <thead>
            <tr>
              <th scope="col">Customer &amp; Project</th>
              <th scope="col">Partner</th>
              <th scope="col">PIC / Sub-PIC</th>
              <th scope="col">Stage</th>
              <th scope="col">Produk</th>
              <th scope="col">Idle</th>
              <th scope="col">Next Action</th>
              <th scope="col">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const canEdit = canEditProjectClient(p, user);
              return (
                <tr key={p.id}>
                  <th scope="row">
                    <button
                      type="button"
                      style={{ background: 'none', border: 'none', padding: 0, textAlign: 'start', fontWeight: 650 }}
                      onClick={() => onOpenProject(p.id)}
                    >
                      {maskCustomerName(p.clientName, privacyMask)}
                    </button>
                    <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>
                      {p.title} · <span className="mono">{p.code}</span>
                    </div>
                  </th>
                  <td data-label="Partner" className="muted">
                    {p.partnerName ? maskCustomerName(p.partnerName, privacyMask) : '—'}
                  </td>
                  <td data-label="PIC / Sub-PIC">
                    {p.members.length === 0 ? (
                      <span className="badge badge-warn">Unassigned</span>
                    ) : (
                      <div className="chip-list">
                        {p.members.slice(0, 2).map((m) => (
                          <span key={m.userId} className="member-pill">
                            <strong>{m.assignmentRole === 'pic' ? 'PIC' : 'Sub'}:</strong> {m.name.split(' ')[0]}
                          </span>
                        ))}
                        {p.members.length > 2 ? <span className="muted" style={{ fontSize: 11 }}>+{p.members.length - 2}</span> : null}
                      </div>
                    )}
                    {p.pmContact ? (
                      <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>PM: {p.pmContact.name}</div>
                    ) : null}
                    {(p.principals || []).length > 0 ? (
                      <div className="muted" style={{ fontSize: 11 }}>
                        Principal: {(p.principals || []).map((pr) => pr.name).join(', ')}
                      </div>
                    ) : null}
                  </td>
                  <td data-label="Stage">
                    <select
                      className="select select-inline"
                      aria-label={`Ubah stage ${p.title}`}
                      disabled={!canEdit || busyId === p.id}
                      value={p.stage}
                      onChange={(e) => void handleInlinePatch(p.id, { stage: e.target.value })}
                    >
                      {PRESALES_STAGES.map((s) => (
                        <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                      ))}
                    </select>
                  </td>
                  <td data-label="Produk">
                    <div className="chip-list">
                      {p.products.length === 0 ? <span className="muted">—</span> : p.products.map((pr) => (
                        <span key={pr.id} className="badge badge-blue">{pr.name}</span>
                      ))}
                    </div>
                  </td>
                  <td data-label="Idle" className="num">
                    <span className={p.daysIdle > 7 ? 'badge badge-warn' : 'badge badge-neutral'}>
                      {p.daysIdle}d idle
                    </span>
                  </td>
                  <td data-label="Next Action" style={{ maxWidth: 200 }}>
                    <div className="truncate" title={p.nextAction}>{p.nextAction || <span className="muted">—</span>}</div>
                  </td>
                  <td data-label="Aksi">
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button type="button" className="btn btn-sm" onClick={() => onOpenProject(p.id)}>
                        Detail
                      </button>
                      {canEdit && p.stage !== 'lost_dropped' ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Handover ke Post-Sales"
                          disabled={busyId === p.id}
                          onClick={() => void handleHandover(p)}
                        >
                          <IconArrowRight size={13} />
                          Handover
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section aria-label="Dashboard Presales">
      <div className="page-header">
        <div>
          <h1 className="page-title">Dashboard Presales</h1>
          <p className="page-subtitle">Pipeline opportunity, stage breakdown, quick update pre-sync, dan handover ke Post-Sales.</p>
        </div>
        <div className="header-cta-row">
          <button
            type="button"
            className={quickUpdateMode ? 'btn btn-primary' : 'btn'}
            aria-pressed={quickUpdateMode}
            onClick={() => onQuickUpdateModeChange(!quickUpdateMode)}
          >
            <IconZap size={15} />
            {quickUpdateMode ? 'Keluar Quick Update' : 'Quick Update'}
          </button>
          <button type="button" className="btn btn-primary" onClick={onCreateOpportunity}>
            <IconPlus size={15} />
            New Opportunity
          </button>
        </div>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="kpi-row">
        <div className="kpi">
          <div className="kpi-label">Ongoing Deals</div>
          <div className="kpi-value">{ongoingAll.length}</div>
          <div className="kpi-sub">{ongoingAll.filter((p) => !p.noCurrentActivity).length} aktif · {ongoingAll.filter((p) => p.noCurrentActivity).length} no activity</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Stale &gt; 7 Hari</div>
          <div className="kpi-value" style={{ color: ongoingAll.some((p) => p.daysIdle > 7 && !p.noCurrentActivity) ? 'var(--amber)' : undefined }}>
            {ongoingAll.filter((p) => p.daysIdle > 7 && !p.noCurrentActivity).length}
          </div>
          <div className="kpi-sub">Perlu update pre-sync</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Unassigned SE</div>
          <div className="kpi-value">{ongoingAll.filter((p) => p.members.length === 0).length}</div>
          <div className="kpi-sub">Belum memiliki PIC</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Won / Siap Handover</div>
          <div className="kpi-value" style={{ color: 'var(--emerald)' }}>
            {presalesAll.filter((p) => p.stage === 'won_handover').length}
          </div>
          <div className="kpi-sub">Klik Handover untuk pindah ke Post-Sales</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Pipeline by Stage</h2>
            <div className="card-meta">Active ongoing (indigo) vs No current activity (abu-abu)</div>
          </div>
          <button type="button" className="btn btn-sm" aria-pressed={showStageTable} onClick={() => setShowStageTable((v) => !v)}>
            {showStageTable ? 'Show Chart' : 'Show Table'}
          </button>
        </div>
        {showStageTable ? (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Stage</th>
                <th scope="col">Active</th>
                <th scope="col">No Activity</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {stageCounts.map((s) => (
                <tr key={s.stage}>
                  <th scope="row">{STAGE_LABELS[s.stage]}</th>
                  <td className="num">{s.active}</td>
                  <td className="num">{s.idle}</td>
                  <td className="num"><strong>{s.active + s.idle}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="stage-chart">
            {stageCounts.map((s) => {
              const total = s.active + s.idle;
              const activePct = (s.active / maxStageCount) * 100;
              const idlePct = (s.idle / maxStageCount) * 100;
              return (
                <div key={s.stage} className="stage-bar-row">
                  <span className="muted">{STAGE_LABELS[s.stage]}</span>
                  <div className="seg-bar" aria-label={`${STAGE_LABELS[s.stage]}: ${s.active} aktif, ${s.idle} tanpa aktivitas`}>
                    <div className="seg-presales" style={{ width: `${activePct}%` }} />
                    <div className="seg-muted" style={{ width: `${idlePct}%` }} />
                  </div>
                  <strong className="num" style={{ textAlign: 'end' }}>{total}</strong>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="tablist" role="tablist" aria-label="Status pipeline presales">
        {([
          ['ongoing', 'Ongoing'],
          ['won', 'Won / Handover'],
          ['lost', 'Lost / Dropped'],
          ['all', 'Semua'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={statusTab === key}
            onClick={() => setStatusTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="pill-btn" aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>
            Project Saya
          </button>
          <button type="button" className="pill-btn" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
            Semua SE
          </button>
        </div>
        <input
          type="search"
          className="input"
          style={{ maxWidth: 230 }}
          placeholder="Cari customer, partner, deal..."
          aria-label="Cari opportunity presales"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="select"
          style={{ maxWidth: 180 }}
          aria-label="Filter produk presales"
          value={productFilter}
          onChange={(e) => setProductFilter(e.target.value)}
        >
          <option value="">Semua Produk</option>
          {products.map((pr) => (
            <option key={pr.id} value={pr.id}>{pr.name}</option>
          ))}
        </select>
        <select
          className="select"
          style={{ maxWidth: 180 }}
          aria-label="Filter PM presales"
          value={pmFilter}
          onChange={(e) => setPmFilter(e.target.value)}
        >
          <option value="">Semua PM</option>
          {contacts.filter((c) => c.roleType === 'pm').map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <button type="button" className="pill-btn" aria-pressed={filterUnassigned} onClick={() => setFilterUnassigned((v) => !v)}>
          Unassigned SE
        </button>
        <button type="button" className="pill-btn" aria-pressed={filterNoActivity} onClick={() => setFilterNoActivity((v) => !v)}>
          No current activity
        </button>
        <button type="button" className="pill-btn" aria-pressed={filterStale} onClick={() => setFilterStale((v) => !v)}>
          Stale &gt;7d
        </button>
        {!quickUpdateMode ? (
          <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 4 }}>
            <button type="button" className={viewMode === 'table' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('table')}>
              Table
            </button>
            <button type="button" className={viewMode === 'kanban' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('kanban')}>
              Kanban
            </button>
          </div>
        ) : null}
      </div>

      {quickUpdateMode ? (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title"><IconZap size={16} /> 5-Min Pre-Sync Quick Update</h2>
              <div className="card-meta">
                Progres hari ini: <strong className="num">{updatedTodayCount} / {presalesAll.length}</strong> updated today
              </div>
            </div>
          </div>
          {filtered.length === 0 ? (
            <p className="muted">Tidak ada opportunity untuk diupdate.</p>
          ) : (
            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel quick update">
              <table className="data-table responsive-table">
                <thead>
                  <tr>
                    <th scope="col">Customer</th>
                    <th scope="col">Stage</th>
                    <th scope="col">Next Action</th>
                    <th scope="col">Idle</th>
                    <th scope="col">Stamp</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => {
                    const canEdit = canEditProjectClient(p, user);
                    return (
                      <tr key={p.id}>
                        <th scope="row">
                          <div>{maskCustomerName(p.clientName, privacyMask)}</div>
                          <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>{p.title}</div>
                        </th>
                        <td data-label="Stage">
                          <select
                            className="select select-inline"
                            disabled={!canEdit || busyId === p.id}
                            value={p.stage}
                            onChange={(e) => void handleInlinePatch(p.id, { stage: e.target.value })}
                          >
                            {PRESALES_STAGES.map((s) => (
                              <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                            ))}
                          </select>
                        </td>
                        <td data-label="Next Action" style={{ minWidth: 230 }}>
                          <input
                            className="input"
                            style={{ minHeight: 30, fontSize: 12.5 }}
                            disabled={!canEdit || busyId === p.id}
                            defaultValue={p.nextAction}
                            placeholder="Ketik lalu tekan Enter/blur..."
                            onBlur={(e) => {
                              if (e.target.value.trim() !== p.nextAction) {
                                void handleInlinePatch(p.id, { nextAction: e.target.value.trim() }, 'Next action tersimpan.');
                              }
                            }}
                          />
                        </td>
                        <td data-label="Idle" className="num">
                          <span className={p.daysIdle > 7 ? 'badge badge-warn' : 'badge badge-ok'}>{p.daysIdle}d</span>
                        </td>
                        <td data-label="Stamp">
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={!canEdit || busyId === p.id}
                            onClick={() => void handleNoChange(p.id)}
                          >
                            <IconCheck size={14} />
                            No change
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <p style={{ margin: '0 0 12px' }}>Belum ada opportunity Presales pada filter ini.</p>
          <button type="button" className="btn btn-primary" onClick={onCreateOpportunity}>
            <IconPlus size={15} />
            Buat Opportunity Pertama
          </button>
        </div>
      ) : viewMode === 'table' ? (
        <>
          <div className="section-label">Active Ongoing ({activeOngoing.length})</div>
          {activeOngoing.length > 0 ? renderTable(activeOngoing, 'Tabel Presales Aktif') : <p className="muted">Tidak ada opportunity aktif.</p>}

          {noActivityRows.length > 0 ? (
            <>
              <div className="section-label">No Current Activity ({noActivityRows.length})</div>
              {renderTable(noActivityRows, 'Tabel Presales Tanpa Aktivitas')}
            </>
          ) : null}
        </>
      ) : (
        <div className="board-grid" aria-label="Kanban Presales">
          {KANBAN_STAGES.map((colStage) => {
            const colItems = filtered.filter((p) => p.stage === colStage);
            return (
              <div key={colStage} className="board-col">
                <div className="board-col-head">
                  <span>{STAGE_LABELS[colStage]}</span>
                  <span className="badge badge-neutral">{colItems.length}</span>
                </div>
                {colItems.length === 0 ? (
                  <p className="muted" style={{ fontSize: 12, margin: 0 }}>Kosong</p>
                ) : (
                  colItems.map((p) => (
                    <button key={p.id} type="button" className="board-card" onClick={() => onOpenProject(p.id)}>
                      <div style={{ fontWeight: 650 }}>{maskCustomerName(p.clientName, privacyMask)}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{p.title}</div>
                      <div className="chip-list">
                        {p.products.map((pr) => <span key={pr.id} className="badge badge-blue">{pr.name}</span>)}
                        {p.daysIdle > 7 ? <span className="badge badge-warn">{p.daysIdle}d idle</span> : null}
                      </div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {p.members.length ? p.members.map((m) => m.name.split(' ')[0]).join(', ') : 'Unassigned'}
                      </div>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
