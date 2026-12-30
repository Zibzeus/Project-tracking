import { useMemo, useState } from 'react';
import {
  type DemoUnitsResponse,
  POSTSALES_STAGES,
  type PovItem,
  POV_STAGES,
  PRESALES_STAGES,
  type ProductItem,
  type Project,
  type RequestsResponse,
  STAGE_LABELS,
  type User,
  type WorkloadResponse,
} from '../types';

interface GrandDashboardViewProps {
  projects: Project[];
  povs: PovItem[];
  demoUnits: DemoUnitsResponse | null;
  products: ProductItem[];
  users: User[];
  workload: WorkloadResponse | null;
  requestsData: RequestsResponse | null;
}

export function GrandDashboardView({
  projects,
  povs,
  demoUnits,
  products,
  users,
  workload,
  requestsData,
}: GrandDashboardViewProps) {
  const [seFilter, setSeFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [showPipelineTable, setShowPipelineTable] = useState(false);
  const [showPovTable, setShowPovTable] = useState(false);
  const [showPostTable, setShowPostTable] = useState(false);

  const scopedProjects = useMemo(() => {
    return projects.filter((p) => {
      if (seFilter && !p.members.some((m) => m.userId === seFilter)) return false;
      if (productFilter && !p.products.some((pr) => pr.id === productFilter)) return false;
      return true;
    });
  }, [projects, seFilter, productFilter]);

  const scopedPovs = useMemo(() => {
    return povs.filter((pv) => {
      if (seFilter && pv.mainPicId !== seFilter && pv.backupPicId !== seFilter) return false;
      if (productFilter && pv.productId !== productFilter) return false;
      return true;
    });
  }, [povs, seFilter, productFilter]);

  const preOngoing = scopedProjects.filter((p) => p.track === 'presales' && p.stage !== 'lost_dropped' && !['done', 'cancelled'].includes(p.status));
  const preWon = scopedProjects.filter((p) => p.track === 'presales' && p.stage === 'won_handover').length + scopedProjects.filter((p) => p.handedOverAt).length;
  const preLost = scopedProjects.filter((p) => p.stage === 'lost_dropped' || p.status === 'cancelled').length;
  const winRate = preWon + preLost > 0 ? Math.round((preWon / (preWon + preLost)) * 100) : 0;

  const activePovs = scopedPovs.filter((p) => p.status === 'active');
  const expiringPovs = activePovs.filter((p) => p.daysToExpiry !== null && p.daysToExpiry <= 14);
  const wonPovs = scopedPovs.filter((p) => p.status === 'won').length;
  const postProjects = scopedProjects.filter((p) => p.track === 'postsales');

  const preStageRows = PRESALES_STAGES.filter((s) => s !== 'lost_dropped').map((s) => ({
    stage: s,
    active: preOngoing.filter((p) => p.stage === s && !p.noCurrentActivity).length,
    idle: preOngoing.filter((p) => p.stage === s && p.noCurrentActivity).length,
  }));
  const maxPre = Math.max(1, ...preStageRows.map((r) => r.active + r.idle));

  const povStageRows = POV_STAGES.map((s) => ({
    stage: s.key,
    label: s.label,
    count: activePovs.filter((p) => p.stage === s.key).length,
  }));
  const maxPov = Math.max(1, ...povStageRows.map((r) => r.count));

  const postStageRows = POSTSALES_STAGES.map((s) => ({
    stage: s,
    count: postProjects.filter((p) => p.stage === s).length,
  }));
  const maxPost = Math.max(1, ...postStageRows.map((r) => r.count));

  return (
    <section aria-label="Grand Dashboard">
      <div className="page-header">
        <div>
          <h1 className="page-title">Grand Dashboard</h1>
          <p className="page-subtitle">Analitik eksekutif lintas modul: Pipeline Presales, PoV, Demo Units, Post-Sales, dan Beban Tim.</p>
        </div>
        <div className="header-cta-row">
          <select className="select" style={{ width: 190 }} aria-label="Filter SE" value={seFilter} onChange={(e) => setSeFilter(e.target.value)}>
            <option value="">All SEs</option>
            {users.filter((u) => u.isActive).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select className="select" style={{ width: 190 }} aria-label="Filter Produk" value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
            <option value="">All Products</option>
            {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
          </select>
        </div>
      </div>

      <div className="kpi-row">
        <div className="kpi">
          <div className="kpi-label">Win Rate</div>
          <div className="kpi-value" style={{ color: 'var(--emerald)' }}>{winRate}%</div>
          <div className="kpi-sub">{preWon} Won / Handover · {preLost} Lost</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Active PoVs</div>
          <div className="kpi-value">{activePovs.length}</div>
          <div className="kpi-sub">{expiringPovs.length} lisensi &le;14 hari · {wonPovs} Won</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Demo Units Utilization</div>
          <div className="kpi-value">{demoUnits?.summary.utilizationPct ?? 0}%</div>
          <div className="kpi-sub">{demoUnits?.summary.ready ?? 0} Ready · {demoUnits?.summary.onPov ?? 0} On PoV · {demoUnits?.summary.booked ?? 0} Booked</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Avg SE Utilization</div>
          <div className="kpi-value">{workload?.summary.avgUtilizationPct ?? 0}%</div>
          <div className="kpi-sub">{workload?.summary.overloadCount ?? 0} Overload · {requestsData?.summary.q1Open ?? 0} Q1 Req</div>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 14 }}>
        <article className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Pipeline by Stage (Presales)</h2>
              <div className="card-meta">Active vs No current activity</div>
            </div>
            <button type="button" className="btn btn-sm" aria-pressed={showPipelineTable} onClick={() => setShowPipelineTable((v) => !v)}>
              {showPipelineTable ? 'Show Chart' : 'Show Table'}
            </button>
          </div>
          {showPipelineTable ? (
            <table className="data-table">
              <thead><tr><th scope="col">Stage</th><th scope="col">Active</th><th scope="col">No Activity</th></tr></thead>
              <tbody>
                {preStageRows.map((r) => (
                  <tr key={r.stage}><th scope="row">{STAGE_LABELS[r.stage]}</th><td className="num">{r.active}</td><td className="num">{r.idle}</td></tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="stage-chart">
              {preStageRows.map((r) => (
                <div key={r.stage} className="stage-bar-row">
                  <span className="muted">{STAGE_LABELS[r.stage]}</span>
                  <div className="seg-bar">
                    <div className="seg-presales" style={{ width: `${(r.active / maxPre) * 100}%` }} />
                    <div className="seg-muted" style={{ width: `${(r.idle / maxPre) * 100}%` }} />
                  </div>
                  <strong className="num" style={{ textAlign: 'end' }}>{r.active + r.idle}</strong>
                </div>
              ))}
            </div>
          )}
        </article>

        <article className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Active PoVs by Stage</h2>
              <div className="card-meta">{expiringPovs.length} lisensi akan expired &le;14 hari</div>
            </div>
            <button type="button" className="btn btn-sm" aria-pressed={showPovTable} onClick={() => setShowPovTable((v) => !v)}>
              {showPovTable ? 'Show Chart' : 'Show Table'}
            </button>
          </div>
          {showPovTable ? (
            <table className="data-table">
              <thead><tr><th scope="col">Stage</th><th scope="col">Jumlah</th></tr></thead>
              <tbody>
                {povStageRows.map((r) => (
                  <tr key={r.stage}><th scope="row">{r.label}</th><td className="num">{r.count}</td></tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="stage-chart">
              {povStageRows.map((r) => (
                <div key={r.stage} className="stage-bar-row">
                  <span className="muted">{r.label}</span>
                  <div className="seg-bar"><div className="seg-presales" style={{ width: `${(r.count / maxPov) * 100}%` }} /></div>
                  <strong className="num" style={{ textAlign: 'end' }}>{r.count}</strong>
                </div>
              ))}
            </div>
          )}
        </article>
      </div>

      <div className="grid-2">
        <article className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Post-Sales by Stage</h2>
              <div className="card-meta">{postProjects.filter((p) => Boolean(p.challenges) || p.status === 'blocked').length} open challenges</div>
            </div>
            <button type="button" className="btn btn-sm" aria-pressed={showPostTable} onClick={() => setShowPostTable((v) => !v)}>
              {showPostTable ? 'Show Chart' : 'Show Table'}
            </button>
          </div>
          {showPostTable ? (
            <table className="data-table">
              <thead><tr><th scope="col">Stage</th><th scope="col">Jumlah</th></tr></thead>
              <tbody>
                {postStageRows.map((r) => (
                  <tr key={r.stage}><th scope="row">{STAGE_LABELS[r.stage]}</th><td className="num">{r.count}</td></tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="stage-chart">
              {postStageRows.map((r) => (
                <div key={r.stage} className="stage-bar-row">
                  <span className="muted">{STAGE_LABELS[r.stage]}</span>
                  <div className="seg-bar"><div className="seg-postsales" style={{ width: `${(r.count / maxPost) * 100}%` }} /></div>
                  <strong className="num" style={{ textAlign: 'end' }}>{r.count}</strong>
                </div>
              ))}
            </div>
          )}
        </article>

        <article className="card">
          <div className="card-header">
            <h2 className="card-title">Demo Units &amp; Product Summary</h2>
          </div>
          <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginBottom: 12 }}>
            <div className="kpi" style={{ padding: 10 }}>
              <div className="kpi-label">Ready</div>
              <div className="kpi-value" style={{ fontSize: 20, color: 'var(--emerald)' }}>{demoUnits?.summary.ready ?? 0}</div>
            </div>
            <div className="kpi" style={{ padding: 10 }}>
              <div className="kpi-label">On PoV</div>
              <div className="kpi-value" style={{ fontSize: 20, color: 'var(--accent-text)' }}>{demoUnits?.summary.onPov ?? 0}</div>
            </div>
            <div className="kpi" style={{ padding: 10 }}>
              <div className="kpi-label">Booked</div>
              <div className="kpi-value" style={{ fontSize: 20, color: 'var(--amber)' }}>{demoUnits?.summary.booked ?? 0}</div>
            </div>
          </div>
          <div className="list-stack">
            {products.map((pr) => (
              <div key={pr.id} className="list-row" style={{ padding: '7px 10px' }}>
                <span><strong>{pr.name}</strong> <span className="muted">({pr.specialists.length} SE)</span></span>
                <span className="badge badge-blue">{pr.presalesCount} Pre · {pr.postsalesCount} Post</span>
              </div>
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}
