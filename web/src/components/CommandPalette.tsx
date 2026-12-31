import { useMemo, useState } from 'react';
import {
  maskCustomerName,
  type ProductItem,
  type Project,
  STAGE_LABELS,
  type User,
} from '../types';
import { ModalDialog } from './ModalDialog';

export type NavPageKey =
  | 'command'
  | 'grand'
  | 'presales'
  | 'povs'
  | 'hardware'
  | 'postsales'
  | 'sizing'
  | 'showcase'
  | 'biweekly'
  | 'workload'
  | 'products'
  | 'requests'
  | 'team'
  | 'audit'
  | 'settings';

interface CommandPaletteProps {
  open: boolean;
  isLead: boolean;
  privacyMask: boolean;
  projects: Project[];
  products: ProductItem[];
  users: User[];
  onClose: () => void;
  onNavigate: (page: NavPageKey) => void;
  onOpenProject: (projectId: string) => void;
  onOpenQuickUpdate: () => void;
}

const PAGES: Array<{ key: NavPageKey; label: string; desc: string }> = [
  { key: 'command', label: 'Command Center', desc: 'Daily AI Advisor, Monday Take Notes, alert & snapshot beban' },
  { key: 'grand', label: 'Grand Dashboard', desc: 'Analitik eksekutif lintas modul & Win Rate' },
  { key: 'presales', label: 'Pre-Sales Pipeline', desc: 'Pipeline opportunity, stage bar, Kanban & quick update' },
  { key: 'povs', label: 'PoV Tracker', desc: 'Success criteria, expiry lisensi & demo unit sync' },
  { key: 'hardware', label: 'Demo Units & Inventaris', desc: 'Pool unit demo, aksesoris SFP/kabel & audit log' },
  { key: 'postsales', label: 'Post-Sales', desc: 'Delivery, implementasi, BAST & challenges' },
  { key: 'sizing', label: 'BOM & VM Sizing', desc: 'Modules builder (ExtraHop/CrowdStrike/dll.) & kalkulator VM' },
  { key: 'showcase', label: 'Content Showcase', desc: 'Dokumen presentasi lokal & link eksternal' },
  { key: 'biweekly', label: 'Biweekly Sync Hub', desc: 'Arsip rapat & impor Monday Take Notes AI' },
  { key: 'workload', label: 'Workload Monitor', desc: 'Skor beban berbobot tiap member & risiko overload' },
  { key: 'products', label: 'Product Hub', desc: 'Master produk (CrowdStrike/ExtraHop), SE & project' },
  { key: 'requests', label: 'Request & Matrix', desc: 'Request member ke Leader Team & Matrix Prioritas 2×2' },
  { key: 'team', label: 'Tim IT', desc: 'Daftar member, dual-role, kapasitas & spesialisasi produk' },
  { key: 'audit', label: 'Audit Log', desc: 'Riwayat perubahan semua modul (dibuat/diubah siapa)' },
  { key: 'settings', label: 'Pengaturan', desc: 'Profil, disk lokal, Cloudflare Workers AI & webhook' },
];

export function CommandPalette({
  open,
  isLead,
  privacyMask,
  projects,
  products,
  users,
  onClose,
  onNavigate,
  onOpenProject,
  onOpenQuickUpdate,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const visiblePages = useMemo(
    () => (isLead ? PAGES : PAGES.filter((p) => p.key !== 'team' && p.key !== 'audit' && p.key !== 'settings')),
    [isLead]
  );

  const matchedPages = useMemo(
    () => visiblePages.filter((p) => !q || `${p.label} ${p.desc}`.toLowerCase().includes(q)),
    [visiblePages, q]
  );

  const matchedProjects = useMemo(
    () =>
      projects
        .filter((p) =>
          !q ||
          p.title.toLowerCase().includes(q) ||
          p.clientName.toLowerCase().includes(q) ||
          p.partnerName.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          p.products.some((pr) => pr.name.toLowerCase().includes(q))
        )
        .slice(0, 8),
    [projects, q]
  );

  const matchedProducts = useMemo(
    () => products.filter((p) => q && (p.name.toLowerCase().includes(q) || p.vendor.toLowerCase().includes(q))).slice(0, 4),
    [products, q]
  );

  const matchedUsers = useMemo(
    () => users.filter((u) => q && u.isActive && u.name.toLowerCase().includes(q)).slice(0, 4),
    [users, q]
  );

  function closeAndReset() {
    setQuery('');
    onClose();
  }

  return (
    <ModalDialog open={open} title="Quick Jump (⌘K)" onClose={closeAndReset}>
      <div className="dialog-body form-stack">
        <input
          className="input"
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari halaman, customer, partner, kode project, produk, atau SE..."
          aria-label="Pencarian cepat"
        />

        <div className="list-stack">
          {!q ? (
            <button
              type="button"
              className="list-row"
              onClick={() => {
                closeAndReset();
                onOpenQuickUpdate();
              }}
            >
              <div>
                <strong>5-Min Pre-Sync Update</strong>
                <div className="muted" style={{ fontSize: 12 }}>Update cepat deal presales yang stale sebelum sync</div>
              </div>
              <span className="badge badge-accent">Aksi Cepat</span>
            </button>
          ) : null}

          {matchedPages.length > 0 ? (
            <>
              <div className="section-label" style={{ margin: '6px 0 2px' }}>Halaman</div>
              {matchedPages.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  className="list-row"
                  onClick={() => {
                    closeAndReset();
                    onNavigate(p.key);
                  }}
                >
                  <div>
                    <strong>{p.label}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{p.desc}</div>
                  </div>
                  <span className="muted" style={{ fontSize: 12 }}>Buka →</span>
                </button>
              ))}
            </>
          ) : null}

          {matchedProjects.length > 0 ? (
            <>
              <div className="section-label" style={{ margin: '6px 0 2px' }}>Project</div>
              {matchedProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="list-row"
                  onClick={() => {
                    closeAndReset();
                    onOpenProject(p.id);
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate">
                      <strong>{p.title}</strong>{' '}
                      <span className="mono muted">{p.code}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {maskCustomerName(p.clientName, privacyMask)}
                      {p.partnerName ? ` · Partner: ${maskCustomerName(p.partnerName, privacyMask)}` : ''}
                    </div>
                  </div>
                  <span className="badge badge-neutral">
                    {p.track === 'postsales' ? 'Post' : 'Pre'} · {STAGE_LABELS[p.stage]}
                  </span>
                </button>
              ))}
            </>
          ) : null}

          {matchedProducts.length > 0 ? (
            <>
              <div className="section-label" style={{ margin: '6px 0 2px' }}>Produk</div>
              {matchedProducts.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  className="list-row"
                  onClick={() => {
                    closeAndReset();
                    onNavigate('products');
                  }}
                >
                  <div>
                    <strong>{pr.name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{pr.vendor || pr.category}</div>
                  </div>
                  <span className="badge badge-blue">{pr.activeProjectCount} project</span>
                </button>
              ))}
            </>
          ) : null}

          {matchedUsers.length > 0 ? (
            <>
              <div className="section-label" style={{ margin: '6px 0 2px' }}>Anggota Tim</div>
              {matchedUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="list-row"
                  onClick={() => {
                    closeAndReset();
                    onNavigate('workload');
                  }}
                >
                  <div>
                    <strong>{u.name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>
                  </div>
                  <span className="muted" style={{ fontSize: 12 }}>Lihat beban →</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      </div>
    </ModalDialog>
  );
}
