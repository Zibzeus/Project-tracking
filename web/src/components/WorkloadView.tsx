import { useMemo, useState } from 'react';
import { api } from '../api';
import {
  isLeaderOrAdmin,
  LOAD_LEVEL_LABELS,
  loadBadgeClass,
  type LoadLevel,
  maskCustomerName,
  PRIORITY_LABELS,
  type ProductItem,
  ROLE_LABELS,
  STAGE_LABELS,
  type User,
  type WorkloadMember,
  type WorkloadResponse,
} from '../types';
import { ModalDialog } from './ModalDialog';

interface WorkloadViewProps {
  user: User;
  workload: WorkloadResponse | null;
  products: ProductItem[];
  privacyMask: boolean;
  onOpenProject: (projectId: string) => void;
  onRefresh: () => void;
}

export function WorkloadView({
  user,
  workload,
  products,
  privacyMask,
  onOpenProject,
  onRefresh,
}: WorkloadViewProps) {
  const [roleFilter, setRoleFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [selectedMember, setSelectedMember] = useState<WorkloadMember | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filteredMembers = useMemo(() => {
    if (!workload) return [];
    return workload.members.filter((m) => {
      if (roleFilter && m.role !== roleFilter && m.secondaryRole !== roleFilter) return false;
      if (levelFilter && m.loadLevel !== (levelFilter as LoadLevel)) return false;
      if (productFilter && !m.products.some((p) => p.productId === productFilter)) return false;
      return true;
    });
  }, [workload, roleFilter, productFilter, levelFilter]);

  async function handleCapacitySave(member: WorkloadMember, rawValue: string) {
    const val = Number(rawValue);
    if (!Number.isFinite(val) || val === member.maxLoadCapacity) return;
    setError(null);
    setNotice(null);
    try {
      await api.updateUser(member.userId, { maxLoadCapacity: val });
      setNotice(`Kapasitas maksimal ${member.name} diperbarui menjadi ${val} poin.`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui kapasitas.');
    }
  }

  return (
    <section aria-label="Workload Monitor">
      <div className="page-header">
        <div>
          <h1 className="page-title">Workload Monitor</h1>
          <p className="page-subtitle">
            Cek beban kerja berbobot tiap member (Presales + Post-Sales) untuk mendeteksi siapa yang terlalu High atau Overload.
          </p>
        </div>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="kpi-row">
        <div className="kpi">
          <div className="kpi-label">Rata-rata Utilisasi</div>
          <div className="kpi-value">{workload?.summary.avgUtilizationPct ?? 0}%</div>
          <div className="kpi-sub">Dari seluruh member aktif</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Overload (&gt;100%)</div>
          <div className="kpi-value" style={{ color: (workload?.summary.overloadCount ?? 0) > 0 ? 'var(--rose)' : undefined }}>
            {workload?.summary.overloadCount ?? 0}
          </div>
          <div className="kpi-sub">Perlu redistribusi segera</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">High (81–100%)</div>
          <div className="kpi-value" style={{ color: (workload?.summary.highCount ?? 0) > 0 ? 'var(--amber)' : undefined }}>
            {workload?.summary.highCount ?? 0}
          </div>
          <div className="kpi-sub">Mendekati batas kapasitas</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Ringan / Tersedia (&lt;50%)</div>
          <div className="kpi-value" style={{ color: 'var(--emerald)' }}>
            {workload?.summary.lightCount ?? 0}
          </div>
          <div className="kpi-sub">Siap terima project baru</div>
        </div>
      </div>

      <details className="card" style={{ marginBottom: 14, padding: '10px 14px' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Rumus Perhitungan Skor Beban</summary>
        <p className="muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>
          Hanya menghitung project aktif (<em>Done</em>, <em>Cancelled</em>, <em>On Hold</em>, dan <em>No current activity</em> tidak dihitung).
          Bobot peran: <strong>PIC = 1.0</strong>, <strong>Sub-PIC = 0.5</strong>.
          Pengali prioritas: <strong>Critical = 1.5×</strong>, <strong>High = 1.25×</strong>, <strong>Medium = 1.0×</strong>, <strong>Low = 0.75×</strong>.
          Batas status: <strong>Ringan &lt;50%</strong>, <strong>Optimal 50–80%</strong>, <strong>High 81–100%</strong>, <strong>Overload &gt;100%</strong>.
        </p>
      </details>

      <div className="toolbar">
        <select className="select" style={{ maxWidth: 180 }} aria-label="Filter role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="">Semua Role</option>
          <option value="presales">Presales</option>
          <option value="postsales">Post-Sales</option>
          <option value="hybrid_se">Hybrid SE</option>
          <option value="leader_team">Leader Team</option>
          <option value="administrator">Administrator</option>
        </select>
        <select className="select" style={{ maxWidth: 210 }} aria-label="Filter produk SE" value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
          <option value="">Semua Produk Spesialis</option>
          {products.map((pr) => (
            <option key={pr.id} value={pr.id}>{pr.name}</option>
          ))}
        </select>
        <select className="select" style={{ maxWidth: 170 }} aria-label="Filter status beban" value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)}>
          <option value="">Semua Level Beban</option>
          <option value="overload">Overload (&gt;100%)</option>
          <option value="high">High (81–100%)</option>
          <option value="optimal">Optimal (50–80%)</option>
          <option value="light">Ringan (&lt;50%)</option>
        </select>
      </div>

      <div className="table-wrapper" tabIndex={0} role="region" aria-label="Matriks beban kerja member">
        <table className="data-table responsive-table">
          <thead>
            <tr>
              <th scope="col">Member</th>
              <th scope="col">Produk Dipegang</th>
              <th scope="col">Presales</th>
              <th scope="col">Post-Sales</th>
              <th scope="col">Distribusi Kapasitas</th>
              <th scope="col">Max Poin</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredMembers.map((m) => {
              const prePct = Math.min(100, (m.presalesLoad / m.maxLoadCapacity) * 100);
              const postPct = Math.min(100 - prePct, (m.postsalesLoad / m.maxLoadCapacity) * 100);
              return (
                <tr key={m.userId}>
                  <th scope="row">
                    <button
                      type="button"
                      style={{ background: 'none', border: 'none', padding: 0, textAlign: 'start', fontWeight: 650 }}
                      onClick={() => setSelectedMember(m)}
                    >
                      {m.name}
                    </button>
                    <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>{ROLE_LABELS[m.role]}</div>
                  </th>
                  <td data-label="Produk">
                    <div className="chip-list">
                      {m.products.length === 0 ? (
                        <span className="muted" style={{ fontSize: 12 }}>Belum diatur</span>
                      ) : m.products.map((p) => (
                        <span key={p.productId} className={p.proficiency === 'primary' ? 'badge badge-accent' : 'badge badge-neutral'}>
                          {p.name}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td data-label="Presales" className="num">
                    {m.presalesLoad} <span className="muted">({m.presalesCount})</span>
                  </td>
                  <td data-label="Post-Sales" className="num">
                    {m.postsalesLoad} <span className="muted">({m.postsalesCount})</span>
                  </td>
                  <td data-label="Kapasitas" style={{ minWidth: 200 }}>
                    <div className="seg-bar" aria-label={`Utilisasi ${m.utilizationPct}%`}>
                      {m.loadLevel === 'overload' ? (
                        <div className="seg-overload" style={{ width: '100%' }} />
                      ) : (
                        <>
                          <div className="seg-presales" style={{ width: `${prePct}%` }} />
                          <div className="seg-postsales" style={{ width: `${postPct}%` }} />
                        </>
                      )}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginTop: 3 }} className="num muted">
                      <span>{m.totalLoad} / {m.maxLoadCapacity} poin</span>
                      <strong>{m.utilizationPct}%</strong>
                    </div>
                  </td>
                  <td data-label="Max Poin">
                    {isLeaderOrAdmin(user) ? (
                      <input
                        className="input num"
                        type="number"
                        step="0.5"
                        min={1}
                        max={20}
                        style={{ width: 74, minHeight: 29, fontSize: 12 }}
                        defaultValue={m.maxLoadCapacity}
                        aria-label={`Kapasitas maksimal ${m.name}`}
                        onBlur={(e) => void handleCapacitySave(m, e.target.value)}
                      />
                    ) : (
                      <span className="num">{m.maxLoadCapacity}</span>
                    )}
                  </td>
                  <td data-label="Status">
                    <button
                      type="button"
                      className={loadBadgeClass(m.loadLevel)}
                      onClick={() => setSelectedMember(m)}
                    >
                      {LOAD_LEVEL_LABELS[m.loadLevel]}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {(workload?.unassignedProjects.length ?? 0) > 0 ? (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-header">
            <h2 className="card-title" style={{ color: 'var(--amber)' }}>
              Project Aktif Tanpa PIC ({workload?.unassignedProjects.length})
            </h2>
          </div>
          <div className="list-stack">
            {workload?.unassignedProjects.map((p) => (
              <button key={p.id} type="button" className="list-row" onClick={() => onOpenProject(p.id)}>
                <div>
                  <strong>{maskCustomerName(p.clientName, privacyMask)}</strong> — {p.title}
                  <div className="muted" style={{ fontSize: 12 }}>
                    {p.track === 'postsales' ? 'Post-Sales' : 'Presales'} · {STAGE_LABELS[p.stage]}
                  </div>
                </div>
                <span className="badge badge-warn">Assign PIC →</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <ModalDialog
        open={Boolean(selectedMember)}
        title={selectedMember ? `Rincian Beban — ${selectedMember.name}` : 'Rincian Beban'}
        onClose={() => setSelectedMember(null)}
        wide
      >
        {selectedMember ? (
          <div className="dialog-body form-stack">
            <div className="chip-list">
              <span className={loadBadgeClass(selectedMember.loadLevel)}>
                {LOAD_LEVEL_LABELS[selectedMember.loadLevel]} · {selectedMember.utilizationPct}%
              </span>
              <span className="badge badge-accent">Presales: {selectedMember.presalesLoad} poin ({selectedMember.presalesCount})</span>
              <span className="badge badge-ok">Post-Sales: {selectedMember.postsalesLoad} poin ({selectedMember.postsalesCount})</span>
            </div>

            {selectedMember.assignments.length === 0 ? (
              <p className="muted">Member ini sedang tidak memiliki beban project aktif.</p>
            ) : (
              <div className="table-wrapper" tabIndex={0} role="region" aria-label="Daftar project kontribusi beban">
                <table className="data-table responsive-table">
                  <thead>
                    <tr>
                      <th scope="col">Project</th>
                      <th scope="col">Track / Stage</th>
                      <th scope="col">Peran</th>
                      <th scope="col">Prioritas</th>
                      <th scope="col">Poin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedMember.assignments.map((a) => (
                      <tr key={a.projectId} style={{ cursor: 'pointer' }} onClick={() => {
                        setSelectedMember(null);
                        onOpenProject(a.projectId);
                      }}>
                        <th scope="row">
                          <div>{maskCustomerName(a.clientName, privacyMask)} — {a.title}</div>
                          <div className="muted" style={{ fontSize: 11.5, fontWeight: 400 }}>
                            <span className="mono">{a.code}</span>
                            {a.products.length ? ` · ${a.products.map((p) => p.name).join(', ')}` : ''}
                          </div>
                        </th>
                        <td data-label="Track">
                          {a.track === 'postsales' ? 'Post-Sales' : 'Presales'} · {STAGE_LABELS[a.stage]}
                        </td>
                        <td data-label="Peran">{a.assignmentRole === 'pic' ? 'PIC (1.0)' : 'Sub-PIC (0.5)'}</td>
                        <td data-label="Prioritas">{PRIORITY_LABELS[a.priority]} ({a.multiplier}×)</td>
                        <td data-label="Poin" className="num"><strong>{a.points}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </ModalDialog>
    </section>
  );
}
