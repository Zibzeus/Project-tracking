import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, setStoredToken } from './api';
import { CommandCenterView } from './components/CommandCenterView';
import { CommandPalette, type NavPageKey } from './components/CommandPalette';
import { CreateProjectDialog } from './components/CreateProjectDialog';
import {
  IconBell,
  IconDeploy,
  IconEye,
  IconEyeOff,
  IconGauge,
  IconHome,
  IconLayers,
  IconLogout,
  IconMatrix,
  IconMoon,
  IconPipeline,
  IconSearch,
  IconSettings,
  IconSun,
  IconUsers,
} from './components/Icons';
import { PostSalesDashboardView } from './components/PostSalesDashboardView';
import { PresalesDashboardView } from './components/PresalesDashboardView';
import { ProductHubView } from './components/ProductHubView';
import { ProjectDetailDialog } from './components/ProjectDetailDialog';
import { RequestsMatrixView } from './components/RequestsMatrixView';
import { SettingsView } from './components/SettingsView';
import { SetupAuthView } from './components/SetupAuthView';
import { TeamView } from './components/TeamView';
import { WorkloadView } from './components/WorkloadView';
import {
  maskCustomerName,
  type ProductItem,
  type Project,
  type ProjectTrack,
  type RequestsResponse,
  ROLE_LABELS,
  type User,
  type WorkloadResponse,
} from './types';

type AuthState =
  | { kind: 'loading' }
  | { kind: 'setup' }
  | { kind: 'login' }
  | { kind: 'ready'; user: User };

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'SE';
}

export default function App() {
  const [auth, setAuth] = useState<AuthState>({ kind: 'loading' });
  const [page, setPage] = useState<NavPageKey>('command');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('vti_se_hub_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [privacyMask, setPrivacyMask] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [quickUpdateMode, setQuickUpdateMode] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [workload, setWorkload] = useState<WorkloadResponse | null>(null);
  const [requestsData, setRequestsData] = useState<RequestsResponse | null>(null);

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTrack, setCreateTrack] = useState<ProjectTrack>('presales');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('vti_se_hub_theme', theme);
    } catch {
      // Ignore private-mode storage errors.
    }
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.authStatus(controller.signal)
      .then((res) => {
        if (res.needsSetup) setAuth({ kind: 'setup' });
        else if (res.user) setAuth({ kind: 'ready', user: res.user });
        else setAuth({ kind: 'login' });
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setAuth({ kind: 'login' });
      });
    return () => controller.abort();
  }, []);

  const refreshAll = useCallback(async (signal?: AbortSignal) => {
    const results = await Promise.allSettled([
      api.listProjects({ scope: 'all' }, signal),
      api.listUsers(signal),
      api.listProducts(signal),
      api.getWorkload(signal),
      api.listRequests(signal),
    ]);
    if (results[0].status === 'fulfilled') setProjects(results[0].value.projects);
    if (results[1].status === 'fulfilled') setUsers(results[1].value.users);
    if (results[2].status === 'fulfilled') setProducts(results[2].value.products);
    if (results[3].status === 'fulfilled') setWorkload(results[3].value);
    if (results[4].status === 'fulfilled') setRequestsData(results[4].value);
  }, []);

  useEffect(() => {
    if (auth.kind !== 'ready') return;
    const controller = new AbortController();
    void refreshAll(controller.signal);
    return () => controller.abort();
  }, [auth.kind, refreshAll]);

  const alerts = useMemo(() => {
    const list: Array<{ key: string; title: string; detail: string; kind: 'overload' | 'blocked' | 'stale'; action: () => void }> = [];
    for (const m of workload?.members || []) {
      if (m.loadLevel === 'overload') {
        list.push({
          key: `ol-${m.userId}`,
          title: `Overload: ${m.name} (${m.utilizationPct}%)`,
          detail: `${m.totalLoad}/${m.maxLoadCapacity} poin · ${m.presalesCount} Pre · ${m.postsalesCount} Post`,
          kind: 'overload',
          action: () => {
            setAlertsOpen(false);
            setPage('workload');
          },
        });
      }
    }
    for (const p of projects) {
      if (p.status === 'blocked') {
        list.push({
          key: `blk-${p.id}`,
          title: `Blocked: ${maskCustomerName(p.clientName, privacyMask)}`,
          detail: p.title,
          kind: 'blocked',
          action: () => {
            setAlertsOpen(false);
            setSelectedProjectId(p.id);
          },
        });
      } else if (p.daysIdle > 7 && !p.noCurrentActivity && !['done', 'cancelled'].includes(p.status) && p.stage !== 'lost_dropped') {
        list.push({
          key: `st-${p.id}`,
          title: `${p.daysIdle}d idle: ${maskCustomerName(p.clientName, privacyMask)}`,
          detail: p.title,
          kind: 'stale',
          action: () => {
            setAlertsOpen(false);
            setSelectedProjectId(p.id);
          },
        });
      }
    }
    for (const r of requestsData?.requests || []) {
      if (r.quadrant === 'Q1' && ['open', 'in_progress'].includes(r.status)) {
        list.push({
          key: `req-${r.id}`,
          title: `Q1 Request: ${r.title}`,
          detail: `${r.code} · dari ${r.requesterName}`,
          kind: 'blocked',
          action: () => {
            setAlertsOpen(false);
            setPage('requests');
          },
        });
      }
    }
    return list;
  }, [workload, projects, requestsData, privacyMask]);

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Clear local session regardless.
    }
    setStoredToken(null);
    setProjects([]);
    setUsers([]);
    setProducts([]);
    setWorkload(null);
    setRequestsData(null);
    setSelectedProjectId(null);
    setAuth({ kind: 'login' });
  }

  function handleOpenByCode(code: string) {
    const found = projects.find((p) => p.code === code);
    if (found) setSelectedProjectId(found.id);
  }

  if (auth.kind === 'loading') {
    return (
      <main className="auth-screen">
        <p className="muted">Memuat Disti SE Hub...</p>
      </main>
    );
  }

  if (auth.kind === 'setup' || auth.kind === 'login') {
    return (
      <SetupAuthView
        needsSetup={auth.kind === 'setup'}
        onAuthenticated={(user) => {
          setPage('command');
          setAuth({ kind: 'ready', user });
        }}
      />
    );
  }

  const presalesActiveCount = projects.filter((p) => p.track === 'presales' && !['done', 'cancelled'].includes(p.status) && p.stage !== 'lost_dropped').length;
  const postsalesActiveCount = projects.filter((p) => p.track === 'postsales' && !['done', 'cancelled'].includes(p.status)).length;
  const overloadCount = workload?.summary.overloadCount ?? 0;
  const q1OpenCount = requestsData?.summary.q1Open ?? 0;

  return (
    <div>
      <header className="top-header">
        <div className="header-brand">
          <img
            src={theme === 'dark' ? '/virtus-logo-white.webp' : '/virtus-logo.webp'}
            alt="Virtus Technology Indonesia"
            className="header-logo-img"
          />
          <div className="header-divider hdr-hide-sm" aria-hidden="true" />
          <div className="truncate hdr-hide-sm">
            <div className="header-title">SE Hub</div>
            <div className="header-subtitle">Presales · Post-Sales · Workload · Products</div>
          </div>
        </div>

        <div className="header-actions">
          <button type="button" className="hdr-btn" onClick={() => setPaletteOpen(true)} aria-label="Pencarian cepat">
            <IconSearch size={14} />
            <span className="hdr-hide-sm">Quick Jump</span>
            <span className="hdr-kbd hdr-hide-sm">⌘K</span>
          </button>

          <button
            type="button"
            className={privacyMask ? 'hdr-btn hdr-btn-active' : 'hdr-btn'}
            aria-pressed={privacyMask}
            onClick={() => setPrivacyMask((v) => !v)}
            title="Samarkan nama customer saat screen-share"
          >
            {privacyMask ? <IconEyeOff size={15} /> : <IconEye size={15} />}
            <span className="hdr-hide-sm">{privacyMask ? 'Mask On' : 'Mask'}</span>
          </button>

          <button
            type="button"
            className="hdr-btn"
            aria-label={theme === 'dark' ? 'Ubah ke Light Mode' : 'Ubah ke Dark Mode'}
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <IconSun size={15} /> : <IconMoon size={15} />}
          </button>

          <div className="popover-anchor">
            <button
              type="button"
              className="hdr-btn"
              aria-expanded={alertsOpen}
              aria-label={`Alert Center (${alerts.length})`}
              onClick={() => setAlertsOpen((v) => !v)}
            >
              <IconBell size={15} />
              {alerts.length > 0 ? <span className="hdr-badge">{alerts.length}</span> : null}
            </button>
            {alertsOpen ? (
              <div className="popover-panel" role="dialog" aria-label="Alert Center">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong>Alert Center ({alerts.length})</strong>
                  <button type="button" className="btn btn-sm" onClick={() => setAlertsOpen(false)}>Tutup</button>
                </div>
                {alerts.length === 0 ? (
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Tidak ada alert aktif saat ini.</p>
                ) : (
                  <div className="list-stack">
                    {alerts.slice(0, 12).map((a) => (
                      <button key={a.key} type="button" className="list-row" style={{ padding: '7px 9px' }} onClick={a.action}>
                        <div style={{ minWidth: 0 }}>
                          <div className="truncate" style={{ fontWeight: 600, fontSize: 12.5 }}>{a.title}</div>
                          <div className="muted truncate" style={{ fontSize: 11.5 }}>{a.detail}</div>
                        </div>
                        <span className={a.kind === 'stale' ? 'badge badge-warn' : 'badge badge-danger'}>
                          {a.kind === 'overload' ? 'Load' : a.kind === 'blocked' ? 'Blocked' : 'Idle'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>

          <div className="user-pill hdr-hide-sm">
            <div className="avatar" aria-hidden="true">{initials(auth.user.name)}</div>
            <div style={{ lineHeight: 1.15 }}>
              <div style={{ fontSize: 12, fontWeight: 600 }}>{auth.user.name.split(' ')[0]}</div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                {ROLE_LABELS[auth.user.role]}
                {auth.user.secondaryRole ? ` + ${ROLE_LABELS[auth.user.secondaryRole]}` : ''}
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="app-body">
        <aside className="sidebar" aria-label="Navigasi modul">
          <div className="nav-section-label">Operasional</div>
          <button type="button" className="nav-btn" aria-current={page === 'command' ? 'page' : undefined} onClick={() => setPage('command')}>
            <span className="nav-btn-inner">
              {page === 'command' ? <span className="nav-dot" /> : null}
              <IconHome size={16} />
              Command Center
            </span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'presales' ? 'page' : undefined} onClick={() => { setQuickUpdateMode(false); setPage('presales'); }}>
            <span className="nav-btn-inner">
              {page === 'presales' ? <span className="nav-dot" /> : null}
              <IconPipeline size={16} />
              Presales
            </span>
            <span className="nav-count">{presalesActiveCount}</span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'postsales' ? 'page' : undefined} onClick={() => setPage('postsales')}>
            <span className="nav-btn-inner">
              {page === 'postsales' ? <span className="nav-dot" /> : null}
              <IconDeploy size={16} />
              Post-Sales
            </span>
            <span className="nav-count">{postsalesActiveCount}</span>
          </button>

          <div className="nav-section-label">Kapasitas &amp; Produk</div>
          <button type="button" className="nav-btn" aria-current={page === 'workload' ? 'page' : undefined} onClick={() => setPage('workload')}>
            <span className="nav-btn-inner">
              {page === 'workload' ? <span className="nav-dot" /> : null}
              <IconGauge size={16} />
              Workload Monitor
            </span>
            {overloadCount > 0 ? <span className="nav-count nav-count-danger">{overloadCount}</span> : null}
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'products' ? 'page' : undefined} onClick={() => setPage('products')}>
            <span className="nav-btn-inner">
              {page === 'products' ? <span className="nav-dot" /> : null}
              <IconLayers size={16} />
              Product Hub
            </span>
            <span className="nav-count">{products.length}</span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'requests' ? 'page' : undefined} onClick={() => setPage('requests')}>
            <span className="nav-btn-inner">
              {page === 'requests' ? <span className="nav-dot" /> : null}
              <IconMatrix size={16} />
              Request &amp; Matrix
            </span>
            {q1OpenCount > 0 ? (
              <span className="nav-count nav-count-danger">{q1OpenCount}</span>
            ) : (requestsData?.summary.openTotal ?? 0) > 0 ? (
              <span className="nav-count">{requestsData?.summary.openTotal}</span>
            ) : null}
          </button>

          <div className="nav-section-label">Sistem</div>
          <button type="button" className="nav-btn" aria-current={page === 'team' ? 'page' : undefined} onClick={() => setPage('team')}>
            <span className="nav-btn-inner">
              {page === 'team' ? <span className="nav-dot" /> : null}
              <IconUsers size={16} />
              Tim IT
            </span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'settings' ? 'page' : undefined} onClick={() => setPage('settings')}>
            <span className="nav-btn-inner">
              {page === 'settings' ? <span className="nav-dot" /> : null}
              <IconSettings size={16} />
              Pengaturan
            </span>
          </button>

          <div className="sidebar-footer">
            <button type="button" className="nav-btn" onClick={() => void handleLogout()}>
              <span className="nav-btn-inner">
                <IconLogout size={16} />
                Keluar
              </span>
            </button>
          </div>
        </aside>

        <main className="main-area">
          {page === 'command' ? (
            <CommandCenterView
              user={auth.user}
              projects={projects}
              workload={workload}
              privacyMask={privacyMask}
              onOpenProject={(id) => setSelectedProjectId(id)}
              onOpenProjectByCode={handleOpenByCode}
              onOpenQuickUpdate={() => {
                setQuickUpdateMode(true);
                setPage('presales');
              }}
              onOpenWorkload={() => setPage('workload')}
              onCreateProject={() => {
                setCreateTrack('presales');
                setCreateOpen(true);
              }}
            />
          ) : null}

          {page === 'presales' ? (
            <PresalesDashboardView
              user={auth.user}
              projects={projects}
              products={products}
              privacyMask={privacyMask}
              quickUpdateMode={quickUpdateMode}
              onQuickUpdateModeChange={setQuickUpdateMode}
              onOpenProject={(id) => setSelectedProjectId(id)}
              onCreateOpportunity={() => {
                setCreateTrack('presales');
                setCreateOpen(true);
              }}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'postsales' ? (
            <PostSalesDashboardView
              user={auth.user}
              projects={projects}
              products={products}
              privacyMask={privacyMask}
              onOpenProject={(id) => setSelectedProjectId(id)}
              onCreateDeployment={() => {
                setCreateTrack('postsales');
                setCreateOpen(true);
              }}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'workload' ? (
            <WorkloadView
              user={auth.user}
              workload={workload}
              products={products}
              privacyMask={privacyMask}
              onOpenProject={(id) => setSelectedProjectId(id)}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'products' ? (
            <ProductHubView
              user={auth.user}
              users={users}
              products={products}
              privacyMask={privacyMask}
              onOpenProject={(id) => setSelectedProjectId(id)}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'requests' ? (
            <RequestsMatrixView
              user={auth.user}
              users={users}
              projects={projects}
              products={products}
              requestsData={requestsData}
              onOpenProject={(id) => setSelectedProjectId(id)}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'team' ? (
            <TeamView
              currentUser={auth.user}
              users={users}
              products={products}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'settings' ? (
            <SettingsView
              user={auth.user}
              onProfileUpdated={(updated) => setAuth({ kind: 'ready', user: updated })}
            />
          ) : null}
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Navigasi seluler">
        <button type="button" className="mobile-nav-btn" aria-current={page === 'command' ? 'page' : undefined} onClick={() => setPage('command')}>
          <IconHome size={18} /><span>Home</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'presales' ? 'page' : undefined} onClick={() => { setQuickUpdateMode(false); setPage('presales'); }}>
          <IconPipeline size={18} /><span>Presales</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'postsales' ? 'page' : undefined} onClick={() => setPage('postsales')}>
          <IconDeploy size={18} /><span>Post-Sales</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'workload' ? 'page' : undefined} onClick={() => setPage('workload')}>
          <IconGauge size={18} /><span>Load</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'requests' ? 'page' : undefined} onClick={() => setPage('requests')}>
          <IconMatrix size={18} /><span>Matrix</span>
        </button>
      </nav>

      <CommandPalette
        open={paletteOpen}
        privacyMask={privacyMask}
        projects={projects}
        products={products}
        users={users}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(next) => setPage(next)}
        onOpenProject={(id) => setSelectedProjectId(id)}
        onOpenQuickUpdate={() => {
          setQuickUpdateMode(true);
          setPage('presales');
        }}
      />

      <CreateProjectDialog
        open={createOpen}
        defaultTrack={createTrack}
        user={auth.user}
        users={users}
        products={products}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          void refreshAll();
          setSelectedProjectId(id);
        }}
      />

      <ProjectDetailDialog
        projectId={selectedProjectId}
        user={auth.user}
        users={users}
        products={products}
        privacyMask={privacyMask}
        onClose={() => setSelectedProjectId(null)}
        onChanged={() => void refreshAll()}
        onDeleted={() => {
          setSelectedProjectId(null);
          void refreshAll();
        }}
      />
    </div>
  );
}
