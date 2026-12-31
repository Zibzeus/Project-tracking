import { useMemo, useState } from 'react';
import { api } from '../api';
import {
  canEditProjectClient,
  formatShortDate,
  maskCustomerName,
  POSTSALES_STAGES,
  type ProductItem,
  type Project,
  STAGE_LABELS,
  type StakeholderContact,
  type User,
} from '../types';
import { IconPlus } from './Icons';

interface PostSalesDashboardViewProps {
  user: User;
  projects: Project[];
  products: ProductItem[];
  contacts: StakeholderContact[];
  privacyMask: boolean;
  onOpenProject: (projectId: string) => void;
  onCreateDeployment: () => void;
  onRefresh: () => void;
}

export function PostSalesDashboardView({
  user,
  projects,
  products,
  contacts,
  privacyMask,
  onOpenProject,
  onCreateDeployment,
  onRefresh,
}: PostSalesDashboardViewProps) {
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [showStageTable, setShowStageTable] = useState(false);
  const [search, setSearch] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [pmFilter, setPmFilter] = useState('');
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const postSalesAll = useMemo(() => projects.filter((p) => p.track === 'postsales'), [projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return postSalesAll.filter((p) => {
      if (scope === 'mine' && !p.myAssignmentRole) return false;
      if (productFilter && !p.products.some((pr) => pr.id === productFilter)) return false;
      if (pmFilter && p.pmContactId !== pmFilter) return false;
      if (blockedOnly && p.status !== 'blocked' && !p.challenges) return false;
      if (q && !(
        p.title.toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        p.partnerName.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q)
      )) return false;
      return true;
    });
  }, [postSalesAll, scope, productFilter, pmFilter, blockedOnly, search]);

  const stageCounts = POSTSALES_STAGES.map((stage) => ({
    stage,
    count: postSalesAll.filter((p) => p.stage === stage).length,
  }));
  const maxStage = Math.max(1, ...stageCounts.map((s) => s.count));

  async function handleInlinePatch(projectId: string, patch: Record<string, unknown>, msg?: string) {
    setBusyId(projectId);
    setError(null);
    setNotice(null);
    try {
      await api.updateProject(projectId, patch);
      if (msg) setNotice(msg);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui deployment.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-label="Dashboard Post-Sales">
      <div className="page-header">
        <div>
          <h1 className="page-title">Dashboard Post-Sales</h1>
          <p className="page-subtitle">Tracking pengiriman hardware, implementasi, UAT/BAST, dan tantangan di lapangan.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onCreateDeployment}>
          <IconPlus size={15} />
          Tambah Deployment
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="kpi-row">
        <div className="kpi">
          <div className="kpi-label">Total Post-Sales</div>
          <div className="kpi-value">{postSalesAll.length}</div>
          <div className="kpi-sub">{postSalesAll.filter((p) => p.status !== 'done').length} masih berjalan</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Staging / Implementation</div>
          <div className="kpi-value">
            {postSalesAll.filter((p) => p.stage === 'staging_transit' || p.stage === 'implementation').length}
          </div>
          <div className="kpi-sub">Sedang dikerjakan tim SE</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Blocked / Ada Kendala</div>
          <div className="kpi-value" style={{ color: postSalesAll.some((p) => p.status === 'blocked') ? 'var(--rose)' : undefined }}>
            {postSalesAll.filter((p) => p.status === 'blocked' || Boolean(p.challenges)).length}
          </div>
          <div className="kpi-sub">Perlu perhatian manager</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">UAT / BAST &amp; Support</div>
          <div className="kpi-value" style={{ color: 'var(--emerald)' }}>
            {postSalesAll.filter((p) => p.stage === 'uat_bast' || p.stage === 'support_done').length}
          </div>
          <div className="kpi-sub">Tahap akhir &amp; maintenance</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Delivery by Stage</h2>
            <div className="card-meta">Distribusi project Post-Sales dari handover hingga BAST/Support</div>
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
                <th scope="col">Jumlah</th>
              </tr>
            </thead>
            <tbody>
              {stageCounts.map((s) => (
                <tr key={s.stage}>
                  <th scope="row">{STAGE_LABELS[s.stage]}</th>
                  <td className="num"><strong>{s.count}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="stage-chart">
            {stageCounts.map((s) => (
              <div key={s.stage} className="stage-bar-row">
                <span className="muted">{STAGE_LABELS[s.stage]}</span>
                <div className="seg-bar">
                  <div className="seg-postsales" style={{ width: `${(s.count / maxStage) * 100}%` }} />
                </div>
                <strong className="num" style={{ textAlign: 'end' }}>{s.count}</strong>
              </div>
            ))}
          </div>
        )}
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
          placeholder="Cari customer, partner, project..."
          aria-label="Cari deployment post-sales"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="select"
          style={{ maxWidth: 180 }}
          aria-label="Filter produk post-sales"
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
          aria-label="Filter PM post-sales"
          value={pmFilter}
          onChange={(e) => setPmFilter(e.target.value)}
        >
          <option value="">Semua PM</option>
          {contacts.filter((c) => c.roleType === 'pm').map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <button type="button" className="pill-btn" aria-pressed={blockedOnly} onClick={() => setBlockedOnly((v) => !v)}>
          Open Challenges / Blocked
        </button>
        <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 4 }}>
          <button type="button" className={viewMode === 'table' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('table')}>
            Table
          </button>
          <button type="button" className={viewMode === 'kanban' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setViewMode('kanban')}>
            Kanban
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p style={{ margin: '0 0 12px' }}>Belum ada deployment Post-Sales. Anda dapat menambah baru atau klik Handover dari Dashboard Presales.</p>
          <button type="button" className="btn btn-primary" onClick={onCreateDeployment}>
            <IconPlus size={15} />
            Tambah Deployment
          </button>
        </div>
      ) : viewMode === 'table' ? (
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel deployment post-sales">
          <table className="data-table responsive-table">
            <thead>
              <tr>
                <th scope="col">Customer &amp; Project</th>
                <th scope="col">Partner</th>
                <th scope="col">PIC / Sub-PIC</th>
                <th scope="col">Produk</th>
                <th scope="col">Stage</th>
                <th scope="col">Progress</th>
                <th scope="col">Challenges / Notes</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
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
                      <div className="chip-list">
                        {p.members.length === 0 ? (
                          <span className="badge badge-warn">Unassigned</span>
                        ) : p.members.slice(0, 2).map((m) => (
                          <span key={m.userId} className="member-pill">
                            <strong>{m.assignmentRole === 'pic' ? 'PIC' : 'Sub'}:</strong> {m.name.split(' ')[0]}
                          </span>
                        ))}
                      </div>
                      {p.pmContact ? (
                        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>PM: {p.pmContact.name}</div>
                      ) : null}
                      {(p.principals || []).length > 0 ? (
                        <div className="muted" style={{ fontSize: 11 }}>
                          Principal: {(p.principals || []).map((pr) => pr.name).join(', ')}
                        </div>
                      ) : null}
                    </td>
                    <td data-label="Produk">
                      <div className="chip-list">
                        {p.products.length === 0 ? <span className="muted">—</span> : p.products.map((pr) => (
                          <span key={pr.id} className="badge badge-blue">{pr.name}</span>
                        ))}
                      </div>
                    </td>
                    <td data-label="Stage">
                      <select
                        className="select select-inline"
                        aria-label={`Ubah stage ${p.title}`}
                        disabled={!canEdit || busyId === p.id}
                        value={p.stage}
                        onChange={(e) => void handleInlinePatch(p.id, { stage: e.target.value })}
                      >
                        {POSTSALES_STAGES.map((s) => (
                          <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                        ))}
                      </select>
                    </td>
                    <td data-label="Progress" style={{ minWidth: 100 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div className="progress-track">
                          <div className="progress-fill" style={{ width: `${p.progress}%`, background: 'var(--emerald)' }} />
                        </div>
                        <span className="num" style={{ fontSize: 12 }}>{p.progress}%</span>
                      </div>
                    </td>
                    <td data-label="Challenges" style={{ minWidth: 210 }}>
                      <textarea
                        className="textarea"
                        style={{ minHeight: 38, fontSize: 12, padding: '4px 8px' }}
                        disabled={!canEdit || busyId === p.id}
                        defaultValue={p.challenges}
                        placeholder="Catatan kendala / risiko..."
                        onBlur={(e) => {
                          if (e.target.value.trim() !== p.challenges) {
                            void handleInlinePatch(p.id, { challenges: e.target.value.trim() }, 'Challenges tersimpan.');
                          }
                        }}
                      />
                    </td>
                    <td data-label="Target" className="num">{formatShortDate(p.targetDate)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="board-grid" aria-label="Kanban Post-Sales">
          {POSTSALES_STAGES.map((colStage) => {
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
                        {p.status === 'blocked' ? <span className="badge badge-danger">Blocked</span> : null}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }} className="muted">
                        <span>{p.members.length ? p.members.map((m) => m.name.split(' ')[0]).join(', ') : 'Unassigned'}</span>
                        <span className="num">{p.progress}%</span>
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
