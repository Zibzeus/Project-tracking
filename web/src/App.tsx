import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, setStoredToken } from './api';
import { AuditLogView } from './components/AuditLogView';
import { BiweeklySyncView } from './components/BiweeklySyncView';
import { CommandCenterView } from './components/CommandCenterView';
import { CommandPalette, type NavPageKey } from './components/CommandPalette';
import { ContentShowcaseView } from './components/ContentShowcaseView';
import { CreateProjectDialog } from './components/CreateProjectDialog';
import { DemoUnitsView } from './components/DemoUnitsView';
import { GrandDashboardView } from './components/GrandDashboardView';
import {
  IconBell,
  IconCalculator,
  IconChart,
  IconDeploy,
  IconEye,
  IconEyeOff,
  IconFlask,
  IconGauge,
  IconHistory,
  IconHome,
  IconLayers,
  IconLogout,
  IconMatrix,
  IconMoon,
  IconPipeline,
  IconPresentation,
  IconSearch,
  IconServer,
  IconSettings,
  IconSun,
  IconSync,
  IconUsers,
} from './components/Icons';
import { PostSalesDashboardView } from './components/PostSalesDashboardView';
import { PovTrackerView } from './components/PovTrackerView';
import { PresalesDashboardView } from './components/PresalesDashboardView';
import { ProductHubView } from './components/ProductHubView';
import { ProfileModal } from './components/ProfileModal';
import { ProjectWorkspaceView } from './components/ProjectWorkspaceView';
import { RequestsMatrixView } from './components/RequestsMatrixView';
import { SettingsView } from './components/SettingsView';
import { SetupAuthView } from './components/SetupAuthView';
import { SizingHubView } from './components/SizingHubView';
import { TeamView } from './components/TeamView';
import { WorkloadView } from './components/WorkloadView';
import {
  type AccessoriesResponse,
  type BackupApprovalItem,
  type DemoUnitsResponse,
  isLeaderOrAdmin,
  maskCustomerName,
  type PovItem,
  type ProductItem,
  type ProductModule,
  type Project,
  type ProjectTrack,
  type RequestsResponse,
  ROLE_LABELS,
  type ShowcaseItem,
  type SizingQuote,
  type StakeholderContact,
  type SyncMeeting,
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
  const [profileOpen, setProfileOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [quickUpdateMode, setQuickUpdateMode] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [contacts, setContacts] = useState<StakeholderContact[]>([]);
  const [workload, setWorkload] = useState<WorkloadResponse | null>(null);
  const [requestsData, setRequestsData] = useState<RequestsResponse | null>(null);
  const [povs, setPovs] = useState<PovItem[]>([]);
  const [demoUnits, setDemoUnits] = useState<DemoUnitsResponse | null>(null);
  const [accessoriesData, setAccessoriesData] = useState<AccessoriesResponse | null>(null);
  const [backupApprovals, setBackupApprovals] = useState<BackupApprovalItem[]>([]);
  const [sizingQuotes, setSizingQuotes] = useState<SizingQuote[]>([]);
  const [sizingModules, setSizingModules] = useState<ProductModule[]>([]);
  const [showcaseItems, setShowcaseItems] = useState<ShowcaseItem[]>([]);
  const [syncMeetings, setSyncMeetings] = useState<SyncMeeting[]>([]);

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
      api.listPovs(signal),
      api.listDemoUnits(signal),
      api.listAccessories(signal),
      api.listSizingQuotes(undefined, signal),
      api.listSizingModules(signal),
      api.listShowcase(signal),
      api.listSyncMeetings(signal),
      api.listBackupApprovals(signal),
      api.listContacts(signal),
    ]);
    if (results[0].status === 'fulfilled') setProjects(results[0].value.projects);
    if (results[1].status === 'fulfilled') setUsers(results[1].value.users);
    if (results[2].status === 'fulfilled') setProducts(results[2].value.products);
    if (results[3].status === 'fulfilled') setWorkload(results[3].value);
    if (results[4].status === 'fulfilled') setRequestsData(results[4].value);
    if (results[5].status === 'fulfilled') setPovs(results[5].value.povs);
    if (results[6].status === 'fulfilled') setDemoUnits(results[6].value);
    if (results[7].status === 'fulfilled') setAccessoriesData(results[7].value);
    if (results[8].status === 'fulfilled') setSizingQuotes(results[8].value.quotes);
    if (results[9].status === 'fulfilled') setSizingModules(results[9].value.modules);
    if (results[10].status === 'fulfilled') setShowcaseItems(results[10].value.items);
    if (results[11].status === 'fulfilled') setSyncMeetings(results[11].value.meetings);
    if (results[12].status === 'fulfilled') setBackupApprovals(results[12].value.items);
    if (results[13].status === 'fulfilled') setContacts(results[13].value.contacts);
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
    if (auth.kind === 'ready' && isLeaderOrAdmin(auth.user)) {
      for (const ap of backupApprovals) {
        list.push({
          key: `bk-${ap.kind}-${ap.entityId}-${ap.userId}`,
          title: `Approval ${ap.kind === 'pov' ? 'Backup PIC' : 'Sub-PIC'}: ${ap.userName}`,
          detail: `${ap.entityCode} · ${maskCustomerName(ap.customerName, privacyMask)} (oleh ${ap.requestedByName || 'Member'})`,
          kind: 'stale',
          action: () => {
            setAlertsOpen(false);
            setPage('requests');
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
    for (const pv of povs) {
      if (pv.status === 'active' && pv.daysToExpiry !== null && pv.daysToExpiry <= 14) {
        list.push({
          key: `pov-${pv.id}`,
          title: pv.daysToExpiry < 0
            ? `PoV Expired ${Math.abs(pv.daysToExpiry)}d: ${maskCustomerName(pv.customerName, privacyMask)}`
            : `PoV Expiry ${pv.daysToExpiry}d: ${maskCustomerName(pv.customerName, privacyMask)}`,
          detail: `${pv.code} · PIC ${pv.mainPicName || '—'}`,
          kind: pv.daysToExpiry < 0 ? 'blocked' : 'stale',
          action: () => {
            setAlertsOpen(false);
            setPage('povs');
          },
        });
      }
    }
    return list;
  }, [workload, projects, requestsData, povs, privacyMask]);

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
    setPovs([]);
    setDemoUnits(null);
    setSizingQuotes([]);
    setSizingModules([]);
    setShowcaseItems([]);
    setSyncMeetings([]);
    setSelectedProjectId(null);
    setAuth({ kind: 'login' });
  }

  function goPage(next: NavPageKey) {
    setSelectedProjectId(null);
    setPage(next);
  }

  function handleOpenByCode(code: string) {
    const found = projects.find((p) => p.code === code);
    if (found) setSelectedProjectId(found.id);
  }

  if (auth.kind === 'loading') {
    return (
      <main className="auth-screen">
        <p className="muted">Memuat Virtus SE Hub...</p>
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
  const activePovCount = povs.filter((p) => p.status === 'active').length;
  const overloadCount = workload?.summary.overloadCount ?? 0;
  const q1OpenCount = requestsData?.summary.q1Open ?? 0;

  return (
    <div>
      <header className="top-header">
        <div className="header-brand">
          <div className="header-logo-wrap">
            <img
              src="/virtus-logo.webp"
              alt="Virtus Technology Indonesia"
              className="header-logo-img"
            />
          </div>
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

          <button
            type="button"
            className="user-pill hdr-hide-sm"
            onClick={() => setProfileOpen(true)}
            title="Klik untuk membuka Profil & Nomor WhatsApp Saya"
            style={{ cursor: 'pointer', background: 'var(--surface-alt)', border: '1px solid var(--border)' }}
          >
            <div className="avatar" aria-hidden="true">{initials(auth.user.name)}</div>
            <div style={{ lineHeight: 1.15, textAlign: 'start' }}>
              <div style={{ fontSize: 12, fontWeight: 600 }}>{auth.user.name.split(' ')[0]}</div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                {ROLE_LABELS[auth.user.role]}
                {auth.user.secondaryRole ? ` + ${ROLE_LABELS[auth.user.secondaryRole]}` : ''}
              </div>
            </div>
          </button>
        </div>
      </header>

      <div className="app-body">
        <aside className="sidebar" aria-label="Navigasi modul">
          <div className="nav-section-label">Ringkasan</div>
          <button type="button" className="nav-btn" aria-current={page === 'command' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('command')}>
            <span className="nav-btn-inner">
              {page === 'command' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconHome size={16} />
              Command Center
            </span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'grand' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('grand')}>
            <span className="nav-btn-inner">
              {page === 'grand' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconChart size={16} />
              Grand Dashboard
            </span>
          </button>

          <div className="nav-section-label">Sales Engineering</div>
          <button type="button" className="nav-btn" aria-current={page === 'presales' && !selectedProjectId ? 'page' : undefined} onClick={() => { setQuickUpdateMode(false); goPage('presales'); }}>
            <span className="nav-btn-inner">
              {page === 'presales' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconPipeline size={16} />
              Pre-Sales Pipeline
            </span>
            <span className="nav-count">{presalesActiveCount}</span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'povs' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('povs')}>
            <span className="nav-btn-inner">
              {page === 'povs' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconFlask size={16} />
              PoV Tracker
            </span>
            <span className="nav-count">{activePovCount}</span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'hardware' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('hardware')}>
            <span className="nav-btn-inner">
              {page === 'hardware' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconServer size={16} />
              Demo Units &amp; Inventaris
            </span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'postsales' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('postsales')}>
            <span className="nav-btn-inner">
              {page === 'postsales' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconDeploy size={16} />
              Post-Sales
            </span>
            <span className="nav-count">{postsalesActiveCount}</span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'sizing' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('sizing')}>
            <span className="nav-btn-inner">
              {page === 'sizing' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconCalculator size={16} />
              BOM &amp; VM Sizing
            </span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'showcase' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('showcase')}>
            <span className="nav-btn-inner">
              {page === 'showcase' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconPresentation size={16} />
              Content Showcase
            </span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'biweekly' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('biweekly')}>
            <span className="nav-btn-inner">
              {page === 'biweekly' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconSync size={16} />
              Biweekly Sync Hub
            </span>
          </button>

          <div className="nav-section-label">Kapasitas &amp; Produk</div>
          <button type="button" className="nav-btn" aria-current={page === 'workload' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('workload')}>
            <span className="nav-btn-inner">
              {page === 'workload' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconGauge size={16} />
              Workload Monitor
            </span>
            {overloadCount > 0 ? <span className="nav-count nav-count-danger">{overloadCount}</span> : null}
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'products' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('products')}>
            <span className="nav-btn-inner">
              {page === 'products' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconLayers size={16} />
              Product Hub
            </span>
            <span className="nav-count">{products.length}</span>
          </button>
          <button type="button" className="nav-btn" aria-current={page === 'requests' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('requests')}>
            <span className="nav-btn-inner">
              {page === 'requests' && !selectedProjectId ? <span className="nav-dot" /> : null}
              <IconMatrix size={16} />
              Request &amp; Matrix
            </span>
            {q1OpenCount > 0 ? (
              <span className="nav-count nav-count-danger">{q1OpenCount}</span>
            ) : (requestsData?.summary.openTotal ?? 0) > 0 ? (
              <span className="nav-count">{requestsData?.summary.openTotal}</span>
            ) : null}
          </button>

          {isLeaderOrAdmin(auth.user) ? (
            <>
              <div className="nav-section-label">Sistem</div>
              <button type="button" className="nav-btn" aria-current={page === 'team' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('team')}>
                <span className="nav-btn-inner">
                  {page === 'team' && !selectedProjectId ? <span className="nav-dot" /> : null}
                  <IconUsers size={16} />
                  Tim IT
                </span>
              </button>
              <button type="button" className="nav-btn" aria-current={page === 'audit' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('audit')}>
                <span className="nav-btn-inner">
                  {page === 'audit' && !selectedProjectId ? <span className="nav-dot" /> : null}
                  <IconHistory size={16} />
                  Audit Log
                </span>
              </button>
              <button type="button" className="nav-btn" aria-current={page === 'settings' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('settings')}>
                <span className="nav-btn-inner">
                  {page === 'settings' && !selectedProjectId ? <span className="nav-dot" /> : null}
                  <IconSettings size={16} />
                  Pengaturan
                </span>
              </button>
            </>
          ) : null}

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
          {selectedProjectId ? (
            <ProjectWorkspaceView
              projectId={selectedProjectId}
              user={auth.user}
              users={users}
              products={products}
              contacts={contacts}
              privacyMask={privacyMask}
              onBack={() => setSelectedProjectId(null)}
              onChanged={() => void refreshAll()}
              onDeleted={() => {
                setSelectedProjectId(null);
                void refreshAll();
              }}
              onOpenPovs={() => goPage('povs')}
            />
          ) : (
            <>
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

          {page === 'grand' ? (
            <GrandDashboardView
              projects={projects}
              povs={povs}
              demoUnits={demoUnits}
              products={products}
              users={users}
              workload={workload}
              requestsData={requestsData}
            />
          ) : null}

          {page === 'presales' ? (
            <PresalesDashboardView
              user={auth.user}
              projects={projects}
              products={products}
              contacts={contacts}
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

          {page === 'povs' ? (
            <PovTrackerView
              user={auth.user}
              users={users}
              projects={projects}
              products={products}
              demoUnits={demoUnits?.units || []}
              accessories={accessoriesData?.accessories || []}
              povs={povs}
              privacyMask={privacyMask}
              onRefresh={() => void refreshAll()}
              onOpenProject={(id) => setSelectedProjectId(id)}
            />
          ) : null}

          {page === 'hardware' ? (
            <DemoUnitsView
              user={auth.user}
              users={users}
              products={products}
              data={demoUnits}
              accessoriesData={accessoriesData}
              privacyMask={privacyMask}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'sizing' ? (
            <SizingHubView
              user={auth.user}
              projects={projects}
              products={products}
              modules={sizingModules}
              quotes={sizingQuotes}
              onRefresh={() => void refreshAll()}
              onOpenProject={(id) => setSelectedProjectId(id)}
            />
          ) : null}

          {page === 'showcase' ? (
            <ContentShowcaseView
              user={auth.user}
              products={products}
              items={showcaseItems}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'biweekly' ? (
            <BiweeklySyncView
              user={auth.user}
              users={users}
              projects={projects}
              meetings={syncMeetings}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'postsales' ? (
            <PostSalesDashboardView
              user={auth.user}
              projects={projects}
              products={products}
              contacts={contacts}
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
              contacts={contacts}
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
              backupApprovals={backupApprovals}
              onOpenProject={(id) => setSelectedProjectId(id)}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'team' && isLeaderOrAdmin(auth.user) ? (
            <TeamView
              currentUser={auth.user}
              users={users}
              products={products}
              onRefresh={() => void refreshAll()}
            />
          ) : null}

          {page === 'audit' && isLeaderOrAdmin(auth.user) ? (
            <AuditLogView
              user={auth.user}
              users={users}
              onOpenProject={(id) => setSelectedProjectId(id)}
            />
          ) : null}

          {page === 'settings' && isLeaderOrAdmin(auth.user) ? (
            <SettingsView
              user={auth.user}
              onProfileUpdated={(updated) => setAuth({ kind: 'ready', user: updated })}
            />
          ) : null}
            </>
          )}
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Navigasi seluler">
        <button type="button" className="mobile-nav-btn" aria-current={page === 'command' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('command')}>
          <IconHome size={18} /><span>Home</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'presales' && !selectedProjectId ? 'page' : undefined} onClick={() => { setQuickUpdateMode(false); goPage('presales'); }}>
          <IconPipeline size={18} /><span>Presales</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'postsales' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('postsales')}>
          <IconDeploy size={18} /><span>Post-Sales</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'povs' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('povs')}>
          <IconFlask size={18} /><span>PoVs</span>
        </button>
        <button type="button" className="mobile-nav-btn" aria-current={page === 'requests' && !selectedProjectId ? 'page' : undefined} onClick={() => goPage('requests')}>
          <IconMatrix size={18} /><span>Matrix</span>
        </button>
      </nav>

      <CommandPalette
        open={paletteOpen}
        isLead={isLeaderOrAdmin(auth.user)}
        privacyMask={privacyMask}
        projects={projects}
        products={products}
        users={users}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(next) => goPage(next)}
        onOpenProject={(id) => setSelectedProjectId(id)}
        onOpenQuickUpdate={() => {
          setQuickUpdateMode(true);
          goPage('presales');
        }}
      />

      <CreateProjectDialog
        open={createOpen}
        defaultTrack={createTrack}
        user={auth.user}
        users={users}
        products={products}
        contacts={contacts}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          void refreshAll();
          setSelectedProjectId(id);
        }}
      />

      <ProfileModal
        open={profileOpen}
        user={auth.user}
        onClose={() => setProfileOpen(false)}
        onUpdated={(updated) => {
          setAuth({ kind: 'ready', user: updated });
          void refreshAll();
        }}
      />
    </div>
  );
}
