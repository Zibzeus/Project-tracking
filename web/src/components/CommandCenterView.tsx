import { useEffect, useState } from 'react';
import { api } from '../api';
import {
  type AiBriefing,
  type BriefingKind,
  type DashboardAiResponse,
  isLeaderOrAdmin,
  LOAD_LEVEL_LABELS,
  loadBadgeClass,
  maskCustomerName,
  POSTSALES_STAGES,
  PRESALES_STAGES,
  type Project,
  STAGE_LABELS,
  type User,
  type WorkloadResponse,
} from '../types';
import { IconAlert, IconCalendar, IconPlus, IconRefresh, IconSparkles, IconZap } from './Icons';

interface CommandCenterViewProps {
  user: User;
  projects: Project[];
  workload: WorkloadResponse | null;
  privacyMask: boolean;
  onOpenProject: (projectId: string) => void;
  onOpenProjectByCode: (code: string) => void;
  onOpenQuickUpdate: () => void;
  onOpenWorkload: () => void;
  onCreateProject: () => void;
}

function providerLabel(provider: string): string {
  if (provider === 'local_summary') return 'Analitik Lokal';
  if (provider.startsWith('cloudflare:')) return 'Cloudflare Workers AI';
  if (provider.startsWith('ollama:')) return 'Ollama Lokal';
  if (provider.startsWith('openai_compat:')) return 'Cloudflare Workers AI / LLM';
  return provider;
}

export function CommandCenterView({
  user,
  projects,
  workload,
  privacyMask,
  onOpenProject,
  onOpenProjectByCode,
  onOpenQuickUpdate,
  onOpenWorkload,
  onCreateProject,
}: CommandCenterViewProps) {
  const [aiData, setAiData] = useState<DashboardAiResponse | null>(null);
  const [advisorTab, setAdvisorTab] = useState<'personal' | 'manager'>('personal');
  const [loadingAi, setLoadingAi] = useState(true);
  const [generatingKind, setGeneratingKind] = useState<BriefingKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingAi(true);
    api.getAiDashboard(controller.signal)
      .then((res) => setAiData(res))
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Gagal memuat AI Advisor.');
      })
      .finally(() => setLoadingAi(false));
    return () => controller.abort();
  }, [user.id]);

  async function handleGenerate(kind: BriefingKind) {
    if (!window.confirm('Paksa refresh akan memanggil AI dan memakai kuota token harian. Lanjutkan?')) return;
    setGeneratingKind(kind);
    setError(null);
    setWarning(null);
    try {
      const res = await api.generateBriefing(kind, false);
      if (res.warning) setWarning(res.warning);
      setAiData((prev) => {
        const base: DashboardAiResponse = prev || { dailyPersonal: null, dailyManager: null, mondayWeekly: null };
        if (kind === 'daily_personal') return { ...base, dailyPersonal: res.briefing };
        if (kind === 'daily_manager') return { ...base, dailyManager: res.briefing };
        return { ...base, mondayWeekly: res.briefing };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat briefing AI.');
    } finally {
      setGeneratingKind(null);
    }
  }

  async function handleToggleItem(briefing: AiBriefing, itemId: string, done: boolean) {
    try {
      const res = await api.toggleBriefingItem(briefing.id, itemId, done);
      setAiData((prev) => {
        if (!prev) return prev;
        if (briefing.kind === 'daily_personal') return { ...prev, dailyPersonal: res.briefing };
        if (briefing.kind === 'daily_manager') return { ...prev, dailyManager: res.briefing };
        return { ...prev, mondayWeekly: res.briefing };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui checklist.');
    }
  }

  const activeProjects = projects.filter((p) => !['done', 'cancelled'].includes(p.status) && p.stage !== 'lost_dropped');
  const staleProjects = activeProjects.filter((p) => p.daysIdle > 7 && !p.noCurrentActivity);
  const blockedProjects = activeProjects.filter((p) => p.status === 'blocked');
  const overloadedMembers = (workload?.members || []).filter((m) => m.loadLevel === 'overload' || m.loadLevel === 'high');

  const canForceRefresh = isLeaderOrAdmin(user);
  const dailyHour = aiData?.schedule?.dailyHour || '07:30';
  const mondayHour = aiData?.schedule?.mondayHour || '07:30';

  const activeBriefing = advisorTab === 'manager' && canForceRefresh
    ? aiData?.dailyManager ?? null
    : aiData?.dailyPersonal ?? null;
  const activeKind: BriefingKind = advisorTab === 'manager' && canForceRefresh
    ? 'daily_manager'
    : 'daily_personal';

  const presalesActive = activeProjects.filter((p) => p.track === 'presales');
  const postsalesActive = activeProjects.filter((p) => p.track === 'postsales');

  return (
    <section aria-label="Command Center">
      <div className="page-header">
        <div>
          <h1 className="page-title">Command Center</h1>
          <p className="page-subtitle">
            Ringkasan harian AI, fokus Senin, deal stale, dan status beban tim SE.
          </p>
        </div>
        <div className="header-cta-row">
          <button type="button" className="btn" onClick={onOpenQuickUpdate}>
            <IconZap size={15} />
            5-Min Pre-Sync Update
          </button>
          <button type="button" className="btn btn-primary" onClick={onCreateProject}>
            <IconPlus size={15} />
            Buat Project
          </button>
        </div>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {warning ? <div className="banner banner-warn">{warning}</div> : null}

      <div className="grid-2" style={{ marginBottom: 14 }}>
        <article className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title"><IconSparkles size={17} /> Daily AI Advisor</h2>
              <div className="card-meta" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span>
                  {activeBriefing
                    ? `${activeBriefing.periodKey} · ${providerLabel(activeBriefing.providerUsed)}`
                    : 'Analisis prioritas pagi ini'}
                </span>
                <span className="badge badge-neutral">Auto {dailyHour} WIB</span>
              </div>
            </div>
            {canForceRefresh ? (
              <button
                type="button"
                className="btn btn-sm"
                disabled={generatingKind === activeKind}
                onClick={() => void handleGenerate(activeKind)}
              >
                <IconRefresh size={14} />
                {generatingKind === activeKind ? 'Memproses...' : 'Paksa Refresh (Admin)'}
              </button>
            ) : null}
          </div>

          {isLeaderOrAdmin(user) ? (
            <div className="tablist" role="tablist" aria-label="Scope AI Advisor">
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={advisorTab === 'personal'}
                onClick={() => setAdvisorTab('personal')}
              >
                My Brief
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={advisorTab === 'manager'}
                onClick={() => setAdvisorTab('manager')}
              >
                Distributor-Wide (Admin / Leader)
              </button>
            </div>
          ) : null}

          {loadingAi ? (
            <p className="muted">Memuat Daily AI Advisor...</p>
          ) : activeBriefing ? (
            <>
              <p style={{ margin: '0 0 8px' }}>{activeBriefing.summary}</p>
              <ul className="checklist">
                {activeBriefing.items.map((item) => (
                  <li key={item.id} className="checklist-item">
                    <input
                      type="checkbox"
                      checked={item.done}
                      aria-label={`Selesai: ${item.text}`}
                      onChange={(e) => void handleToggleItem(activeBriefing, item.id, e.target.checked)}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className={item.done ? 'checklist-done' : undefined}>{item.text}</div>
                      <div className="chip-list" style={{ marginTop: 4 }}>
                        <span className={item.priority === 'high' ? 'badge badge-danger' : item.priority === 'medium' ? 'badge badge-warn' : 'badge badge-neutral'}>
                          {item.priority === 'high' ? 'High' : item.priority === 'medium' ? 'Medium' : 'Low'}
                        </span>
                        {item.projectCode ? (
                          <button type="button" className="badge badge-accent" onClick={() => onOpenProjectByCode(item.projectCode!)}>
                            {item.projectCode}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="empty-state" style={{ padding: '18px 12px' }}>
              <p style={{ margin: '0 0 10px' }}>
                Belum ada Daily Advisor hari ini. Refresh dikunci agar hemat token dan berjalan otomatis tiap hari kerja pukul <strong>{dailyHour} WIB</strong>.
              </p>
              {canForceRefresh ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleGenerate(activeKind)}>
                  Paksa Buat Sekarang (Admin)
                </button>
              ) : null}
            </div>
          )}
        </article>

        <article className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title"><IconCalendar size={17} /> Monday Take Notes</h2>
              <div className="card-meta" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span>
                  {aiData?.mondayWeekly
                    ? `Minggu ${aiData.mondayWeekly.periodKey} · ${providerLabel(aiData.mondayWeekly.providerUsed)}`
                    : 'Otomatis tiap Senin pagi (WIB)'}
                </span>
                <span className="badge badge-neutral">Auto Senin {mondayHour} WIB</span>
              </div>
            </div>
            {canForceRefresh ? (
              <button
                type="button"
                className="btn btn-sm"
                disabled={generatingKind === 'monday_weekly'}
                onClick={() => void handleGenerate('monday_weekly')}
              >
                <IconRefresh size={14} />
                {generatingKind === 'monday_weekly' ? 'Memproses...' : 'Paksa Refresh (Admin)'}
              </button>
            ) : null}
          </div>

          {loadingAi ? (
            <p className="muted">Memuat catatan Senin...</p>
          ) : aiData?.mondayWeekly ? (
            <>
              <p style={{ margin: '0 0 8px' }}>{aiData.mondayWeekly.summary}</p>
              <ul className="checklist">
                {aiData.mondayWeekly.items.map((item) => (
                  <li key={item.id} className="checklist-item">
                    <input
                      type="checkbox"
                      checked={item.done}
                      aria-label={`Selesai: ${item.text}`}
                      onChange={(e) => void handleToggleItem(aiData.mondayWeekly!, item.id, e.target.checked)}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className={item.done ? 'checklist-done' : undefined}>{item.text}</div>
                      {item.projectCode ? (
                        <button
                          type="button"
                          className="badge badge-accent"
                          style={{ marginTop: 4 }}
                          onClick={() => onOpenProjectByCode(item.projectCode!)}
                        >
                          {item.projectCode}
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="empty-state" style={{ padding: '18px 12px' }}>
              <p style={{ margin: '0 0 10px' }}>
                Belum ada Monday Take Notes minggu ini. Briefing dibuat otomatis setiap Senin pukul <strong>{mondayHour} WIB</strong>.
              </p>
              {canForceRefresh ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleGenerate('monday_weekly')}>
                  Paksa Buat Sekarang (Admin)
                </button>
              ) : null}
            </div>
          )}
        </article>
      </div>

      <div className="grid-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Idle &gt; 7 Hari ({staleProjects.length})</h2>
            <button type="button" className="btn btn-sm" onClick={onOpenQuickUpdate}>Pre-Sync →</button>
          </div>
          {staleProjects.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>Semua project aktif telah diperbarui dalam 7 hari terakhir.</p>
          ) : (
            <div className="list-stack">
              {staleProjects.slice(0, 6).map((p) => (
                <button key={p.id} type="button" className="list-row" onClick={() => onOpenProject(p.id)}>
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate">
                      <strong>{maskCustomerName(p.clientName, privacyMask)}</strong> — {p.title}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {p.track === 'postsales' ? 'Post-Sales' : 'Presales'} · {STAGE_LABELS[p.stage]}
                    </div>
                  </div>
                  <span className="badge badge-warn">{p.daysIdle}d idle</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              <IconAlert size={16} />
              Watchlist: Blocked &amp; Beban Tinggi
            </h2>
            <button type="button" className="btn btn-sm" onClick={onOpenWorkload}>Workload →</button>
          </div>
          {blockedProjects.length === 0 && overloadedMembers.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>Tidak ada project blocked atau SE Overload saat ini.</p>
          ) : (
            <div className="list-stack">
              {overloadedMembers.slice(0, 3).map((m) => (
                <button key={m.userId} type="button" className="list-row" onClick={onOpenWorkload}>
                  <div>
                    <strong>{m.name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      Skor {m.totalLoad} / {m.maxLoadCapacity} poin ({m.presalesCount} Pre · {m.postsalesCount} Post)
                    </div>
                  </div>
                  <span className={loadBadgeClass(m.loadLevel)}>
                    {LOAD_LEVEL_LABELS[m.loadLevel]} · {m.utilizationPct}%
                  </span>
                </button>
              ))}
              {blockedProjects.slice(0, 3).map((p) => (
                <button key={p.id} type="button" className="list-row" onClick={() => onOpenProject(p.id)}>
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate">
                      <strong>{maskCustomerName(p.clientName, privacyMask)}</strong> — {p.title}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>{p.challenges || p.latestUpdate?.note || 'Status Blocked'}</div>
                  </div>
                  <span className="badge badge-danger">Blocked</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid-1-2">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Active by Stage</h2>
          </div>
          <div className="section-label" style={{ marginTop: 0 }}>Presales ({presalesActive.length})</div>
          <div className="list-stack">
            {PRESALES_STAGES.filter((s) => s !== 'lost_dropped').map((stage) => {
              const count = presalesActive.filter((p) => p.stage === stage).length;
              return (
                <div key={stage} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span className="muted">{STAGE_LABELS[stage]}</span>
                  <strong className="num">{count}</strong>
                </div>
              );
            })}
          </div>
          <div className="section-label">Post-Sales ({postsalesActive.length})</div>
          <div className="list-stack">
            {POSTSALES_STAGES.map((stage) => {
              const count = postsalesActive.filter((p) => p.stage === stage).length;
              return (
                <div key={stage} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span className="muted">{STAGE_LABELS[stage]}</span>
                  <strong className="num">{count}</strong>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Snapshot Workload Tim</h2>
            <span className="muted" style={{ fontSize: 12 }}>
              Rata-rata utilisasi: <strong className="num">{workload?.summary.avgUtilizationPct ?? 0}%</strong>
            </span>
          </div>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Snapshot beban kerja SE">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Presales</th>
                  <th scope="col">Post-Sales</th>
                  <th scope="col">Beban</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {(workload?.members || []).map((m) => (
                  <tr key={m.userId} style={{ cursor: 'pointer' }} onClick={onOpenWorkload}>
                    <th scope="row">{m.name}</th>
                    <td data-label="Presales" className="num">{m.presalesCount}</td>
                    <td data-label="Post-Sales" className="num">{m.postsalesCount}</td>
                    <td data-label="Beban" className="num">{m.totalLoad} / {m.maxLoadCapacity} ({m.utilizationPct}%)</td>
                    <td data-label="Status">
                      <span className={loadBadgeClass(m.loadLevel)}>{LOAD_LEVEL_LABELS[m.loadLevel]}</span>
                    </td>
                  </tr>
                ))}
                {(workload?.unassignedProjects.length ?? 0) > 0 ? (
                  <tr>
                    <th scope="row" style={{ color: 'var(--amber)' }}>Unassigned</th>
                    <td data-label="Presales" className="num">
                      {workload?.unassignedProjects.filter((p) => p.track === 'presales').length}
                    </td>
                    <td data-label="Post-Sales" className="num">
                      {workload?.unassignedProjects.filter((p) => p.track === 'postsales').length}
                    </td>
                    <td data-label="Beban" className="muted">—</td>
                    <td data-label="Status">
                      <span className="badge badge-warn">{workload?.unassignedProjects.length} perlu PIC</span>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
