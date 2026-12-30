import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  type BomModuleItem,
  formatDateTimeWib,
  isLeaderOrAdmin,
  type ProductItem,
  type ProductModule,
  type Project,
  type SizingQuote,
  type User,
  type VmRow,
} from '../types';
import { IconDownload, IconPlus, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface SizingHubViewProps {
  user: User;
  projects: Project[];
  products: ProductItem[];
  modules: ProductModule[];
  quotes: SizingQuote[];
  onRefresh: () => void;
  onOpenProject: (projectId: string) => void;
}

export function exportBomCsv(title: string, items: BomModuleItem[]) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['Kode Module', 'Nama / Deskripsi', 'Produk / Vendor', 'Kategori', 'Qty', 'Durasi', 'Catatan'].map(esc).join(','),
    ...items.map((i) => [i.sku, i.description, i.vendor, i.category, i.qty, i.term, i.notes].map(esc).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.replace(/[^a-z0-9-_]+/gi, '_') || 'bom'}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function moduleToBomItem(m: ProductModule): BomModuleItem {
  return {
    sku: m.code,
    description: m.name,
    vendor: m.productName || m.vendor || '',
    category: m.category || '',
    qty: Math.max(1, m.defaultQty || 1),
    term: m.defaultTerm || '12 bulan',
    notes: m.defaultNotes || '',
  };
}

/** Collect transitive prerequisite modules in topological order (circular-safe). */
function collectTransitiveDeps(target: ProductModule, byId: Map<string, ProductModule>): ProductModule[] {
  const visited = new Set<string>([target.id]);
  const ordered: ProductModule[] = [];
  function visit(mod: ProductModule) {
    for (const depId of mod.dependencyIds) {
      if (visited.has(depId)) continue;
      visited.add(depId);
      const dep = byId.get(depId);
      if (!dep) continue;
      visit(dep);
      ordered.push(dep);
    }
  }
  visit(target);
  return ordered;
}

export function SizingHubView({
  user,
  projects,
  products,
  modules,
  quotes,
  onRefresh,
  onOpenProject,
}: SizingHubViewProps) {
  const canManageModules = isLeaderOrAdmin(user);

  const [tab, setTab] = useState<'bom' | 'vm' | 'saved'>('bom');
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState('');
  const [productId, setProductId] = useState('');
  const [isPrimary, setIsPrimary] = useState(true);
  const [notes, setNotes] = useState('');

  const [bomItems, setBomItems] = useState<BomModuleItem[]>([]);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);

  const [overhead10, setOverhead10] = useState(true);
  const [hostVcpu, setHostVcpu] = useState(32);
  const [hostRamGb, setHostRamGb] = useState(128);
  const [hostDiskGb, setHostDiskGb] = useState(4000);
  const [vmRows, setVmRows] = useState<VmRow[]>([
    { name: 'ExtraHop EDA Virtual Sensor', vcpu: 8, ramGb: 32, diskGb: 500, qty: 1 },
  ]);

  // Add / Edit module modal state
  const [modModalOpen, setModModalOpen] = useState(false);
  const [editingMod, setEditingMod] = useState<ProductModule | null>(null);
  const [mProductId, setMProductId] = useState('');
  const [mVendor, setMVendor] = useState('');
  const [mCode, setMCode] = useState('');
  const [mName, setMName] = useState('');
  const [mCategory, setMCategory] = useState('');
  const [mDescription, setMDescription] = useState('');
  const [mDepIds, setMDepIds] = useState<string[]>([]);
  const [mDefaultQty, setMDefaultQty] = useState(1);
  const [mDefaultTerm, setMDefaultTerm] = useState('12 bulan');
  const [mDefaultNotes, setMDefaultNotes] = useState('');
  const [modBusy, setModBusy] = useState(false);
  const [modError, setModError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const moduleById = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);
  const moduleByCode = useMemo(
    () => new Map(modules.map((m) => [m.code.trim().toLowerCase(), m])),
    [modules]
  );
  const bomCodes = useMemo(
    () => new Set(bomItems.map((i) => i.sku.trim().toLowerCase()).filter(Boolean)),
    [bomItems]
  );

  const selectedModule = selectedModuleId ? moduleById.get(selectedModuleId) || null : null;

  const groupedModules = useMemo(() => {
    const groups = new Map<string, ProductModule[]>();
    for (const m of modules) {
      const label = m.productName || m.vendor || 'Lainnya';
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(m);
    }
    return Array.from(groups.entries());
  }, [modules]);

  const productsWithoutModules = useMemo(() => {
    const usedIds = new Set(modules.map((m) => m.productId).filter(Boolean));
    return products.filter((p) => p.isActive && !usedIds.has(p.id));
  }, [modules, products]);

  // Missing prerequisite analysis for everything currently in BOM table
  const missingDepsSummary = useMemo(() => {
    const missingMap = new Map<string, { mod: ProductModule; neededBy: Set<string> }>();
    for (const item of bomItems) {
      const mod = moduleByCode.get(item.sku.trim().toLowerCase());
      if (!mod) continue;
      const deps = collectTransitiveDeps(mod, moduleById);
      for (const dep of deps) {
        if (!bomCodes.has(dep.code.trim().toLowerCase())) {
          if (!missingMap.has(dep.id)) {
            missingMap.set(dep.id, { mod: dep, neededBy: new Set() });
          }
          missingMap.get(dep.id)!.neededBy.add(mod.code);
        }
      }
    }
    return Array.from(missingMap.values());
  }, [bomItems, moduleByCode, moduleById, bomCodes]);

  const selectedMissingDeps = useMemo(() => {
    if (!selectedModule) return [];
    return collectTransitiveDeps(selectedModule, moduleById).filter(
      (d) => !bomCodes.has(d.code.trim().toLowerCase())
    );
  }, [selectedModule, moduleById, bomCodes]);

  const factor = overhead10 ? 1.1 : 1.0;
  const totalVcpu = Math.ceil(vmRows.reduce((s, r) => s + r.vcpu * r.qty, 0) * factor);
  const totalRam = Math.ceil(vmRows.reduce((s, r) => s + r.ramGb * r.qty, 0) * factor);
  const totalDisk = Math.ceil(vmRows.reduce((s, r) => s + r.diskGb * r.qty, 0) * factor);

  const surplusVcpu = hostVcpu - totalVcpu;
  const surplusRam = hostRamGb - totalRam;
  const surplusDisk = hostDiskGb - totalDisk;

  function addModulesToBom(modsToAdd: ProductModule[]) {
    setBomItems((prev) => {
      const existingCodes = new Set(prev.map((i) => i.sku.trim().toLowerCase()).filter(Boolean));
      const added: BomModuleItem[] = [];
      for (const mod of modsToAdd) {
        const key = mod.code.trim().toLowerCase();
        if (existingCodes.has(key)) continue;
        existingCodes.add(key);
        added.push(moduleToBomItem(mod));
      }
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  }

  function addSingleModule(mod: ProductModule) {
    if (bomCodes.has(mod.code.trim().toLowerCase())) {
      setNotice(`Module ${mod.code} sudah ada di tabel BOM (ubah Qty langsung jika perlu).`);
      return;
    }
    addModulesToBom([mod]);
    setNotice(`Module ${mod.name} (${mod.code}) ditambahkan ke BOM.`);
  }

  function addModuleWithDeps(mod: ProductModule) {
    const deps = collectTransitiveDeps(mod, moduleById);
    const list = [...deps, mod];
    addModulesToBom(list);
    setNotice(
      deps.length > 0
        ? `Module ${mod.code} beserta ${deps.length} module terkait ditambahkan ke BOM.`
        : `Module ${mod.code} ditambahkan ke BOM.`
    );
  }

  function addMissingToBom() {
    const toAdd = missingDepsSummary.map((x) => x.mod);
    addModulesToBom(toAdd);
    setNotice(`${toAdd.length} module prasyarat ditambahkan ke BOM.`);
  }

  function addCustomModuleRow() {
    setBomItems((prev) => [
      ...prev,
      { sku: '', description: '', vendor: '', category: '', qty: 1, term: '12 bulan', notes: '' },
    ]);
  }

  function openCreateModule(prefillProductId = '') {
    const prod = products.find((p) => p.id === prefillProductId) || null;
    setEditingMod(null);
    setMProductId(prefillProductId);
    setMVendor(prod ? (prod.vendor || prod.name) : '');
    setMCode('');
    setMName('');
    setMCategory('');
    setMDescription('');
    setMDepIds([]);
    setMDefaultQty(1);
    setMDefaultTerm('12 bulan');
    setMDefaultNotes('');
    setModError(null);
    setModModalOpen(true);
  }

  function openEditModule(mod: ProductModule) {
    setEditingMod(mod);
    setMProductId(mod.productId || '');
    setMVendor(mod.vendor || mod.productName || '');
    setMCode(mod.code);
    setMName(mod.name);
    setMCategory(mod.category || '');
    setMDescription(mod.description || '');
    setMDepIds(mod.dependencyIds || []);
    setMDefaultQty(Math.max(1, mod.defaultQty || 1));
    setMDefaultTerm(mod.defaultTerm || '12 bulan');
    setMDefaultNotes(mod.defaultNotes || '');
    setModError(null);
    setModModalOpen(true);
  }

  async function handleSaveModule(event: FormEvent) {
    event.preventDefault();
    setModBusy(true);
    setModError(null);
    try {
      const payload = {
        productId: mProductId || null,
        vendor: mVendor.trim(),
        code: mCode.trim().toUpperCase(),
        name: mName.trim(),
        category: mCategory.trim(),
        description: mDescription.trim(),
        dependencyIds: mDepIds,
        defaultQty: Math.max(1, Number(mDefaultQty) || 1),
        defaultTerm: mDefaultTerm.trim() || '12 bulan',
        defaultNotes: mDefaultNotes.trim(),
      };
      const result = editingMod
        ? await api.updateSizingModule(editingMod.id, payload)
        : await api.createSizingModule(payload);
      setModModalOpen(false);
      setSelectedModuleId(result.module.id);
      setNotice(
        editingMod
          ? `Module ${result.module.code} berhasil diperbarui.`
          : `Module baru ${result.module.code} berhasil ditambahkan ke katalog.`
      );
      onRefresh();
    } catch (err) {
      setModError(err instanceof Error ? err.message : 'Gagal menyimpan module.');
    } finally {
      setModBusy(false);
    }
  }

  async function handleDeleteModule(mod: ProductModule) {
    const usedWarning = mod.requiredBy.length > 0
      ? `\n\nModule ini dipakai sebagai prasyarat oleh: ${mod.requiredBy.map((r) => r.code).join(', ')}. Keterikatan tersebut akan otomatis dilepas.`
      : '';
    if (!window.confirm(`Hapus module "${mod.name} (${mod.code})" dari katalog?${usedWarning}`)) return;
    setError(null);
    try {
      await api.deleteSizingModule(mod.id);
      if (selectedModuleId === mod.id) setSelectedModuleId(null);
      setNotice(`Module ${mod.code} dihapus dari katalog.`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus module.');
    }
  }

  async function handleSaveQuote(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.createSizingQuote({
        title: title.trim() || 'BOM & Sizing Quote',
        projectId: projectId || null,
        productId: productId || null,
        quoteType: 'combined',
        isPrimary,
        bomItems: bomItems.filter((i) => i.sku.trim() || i.description.trim()),
        vmSpecs: { overhead10, hostVcpu, hostRamGb, hostDiskGb, rows: vmRows },
        notes,
      });
      setNotice('Quote BOM & VM Sizing berhasil disimpan (tersedia juga di tab BOM & Sizing pada detail Project).');
      setTitle('');
      setTab('saved');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan quote.');
    } finally {
      setBusy(false);
    }
  }

  function loadQuote(q: SizingQuote) {
    setTitle(q.title);
    setProjectId(q.projectId || '');
    setProductId(q.productId || '');
    setNotes(q.notes);
    setBomItems(q.bomItems.length ? q.bomItems : []);
    if (q.vmSpecs?.rows) {
      setVmRows(q.vmSpecs.rows);
      setOverhead10(q.vmSpecs.overhead10 ?? true);
      setHostVcpu(q.vmSpecs.hostVcpu ?? 32);
      setHostRamGb(q.vmSpecs.hostRamGb ?? 128);
      setHostDiskGb(q.vmSpecs.hostDiskGb ?? 4000);
    }
    setTab('bom');
  }

  const candidateDeps = useMemo(
    () => modules.filter((m) => m.id !== editingMod?.id),
    [modules, editingMod]
  );

  return (
    <section aria-label="BOM & VM Sizing">
      <div className="page-header">
        <div>
          <h1 className="page-title">BOM &amp; VM Sizing</h1>
          <p className="page-subtitle">
            Builder Modules multi-produk (katalog editable + info fungsi &amp; ketergantungan antar-module) + kalkulator kapasitas VM &amp; simpan versi ke project.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => exportBomCsv(title || 'bom-sizing', bomItems)}>
          <IconDownload size={14} /> Export CSV
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <form onSubmit={handleSaveQuote}>
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Judul Quote</span>
              <input className="input" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: BOM ExtraHop NDR + Sensor DC" />
            </label>
            <label className="field">
              <span className="field-label">Tautkan ke Project (opsional)</span>
              <select className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Standalone (tidak ditautkan)</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.clientName}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Produk Utama</span>
              <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">Pilih produk...</option>
                {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
              </select>
            </label>
            <div style={{ display: 'flex', alignItems: 'end', justifyContent: 'space-between', gap: 8 }}>
              <label className="checkbox-card" style={{ flex: 1 }}>
                <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
                Jadikan Primary Quote
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Menyimpan...' : 'Save Quote'}
              </button>
            </div>
          </div>
        </div>

        <div className="tablist" role="tablist">
          <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'bom'} onClick={() => setTab('bom')}>
            BOM Modules Builder ({bomItems.length})
          </button>
          <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'vm'} onClick={() => setTab('vm')}>
            VM &amp; Host Calculator
          </button>
          <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'saved'} onClick={() => setTab('saved')}>
            Saved Quotes ({quotes.length})
          </button>
        </div>

        {tab === 'bom' ? (
          <div className="form-stack">
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                <div>
                  <div className="section-label" style={{ margin: 0 }}>Katalog Modules per Produk</div>
                  <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
                    Klik module untuk melihat penjelasan fungsi &amp; apakah terikat ke module lain sebelum menambahkan ke BOM.
                  </p>
                </div>
                {canManageModules ? (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => openCreateModule()}>
                    <IconPlus size={14} /> Tambah Module
                  </button>
                ) : null}
              </div>

              {groupedModules.length === 0 ? (
                <div className="empty-state" style={{ padding: '18px 12px' }}>
                  Belum ada module di katalog.
                  {canManageModules ? ' Klik "Tambah Module" untuk mulai menambahkan.' : ''}
                </div>
              ) : (
                groupedModules.map(([groupName, items]) => (
                  <div key={groupName} style={{ marginBottom: 10 }}>
                    <div className="section-label" style={{ marginTop: 6 }}>Modules {groupName}</div>
                    <div className="chip-list">
                      {items.map((m) => {
                        const inBom = bomCodes.has(m.code.trim().toLowerCase());
                        const isSelected = selectedModuleId === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            className={`pill-btn${isSelected ? ' module-pill-active' : ''}`}
                            aria-pressed={isSelected}
                            title={m.description || m.name}
                            onClick={() => setSelectedModuleId(isSelected ? null : m.id)}
                          >
                            <span>{inBom ? '✓ ' : ''}{m.category || m.name}</span>
                            <span className="mono muted" style={{ fontSize: '0.82em' }}>({m.code})</span>
                            {m.dependsOn.length > 0 ? (
                              <span className="module-dep-tag" title={`Terikat ke ${m.dependsOn.length} module lain`}>
                                ↳ {m.dependsOn.length}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}

              {canManageModules && productsWithoutModules.length > 0 ? (
                <div className="chip-list" style={{ marginTop: 6 }}>
                  {productsWithoutModules.map((p) => (
                    <button key={p.id} type="button" className="btn btn-sm" onClick={() => openCreateModule(p.id)}>
                      <IconPlus size={12} /> Tambah module untuk {p.name}
                    </button>
                  ))}
                </div>
              ) : null}

              {selectedModule ? (
                <div className="module-inspector" role="region" aria-label={`Detail module ${selectedModule.name}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 14.5 }}>{selectedModule.name}</strong>
                        <span className="badge badge-neutral mono">{selectedModule.code}</span>
                        <span className="badge badge-accent">{selectedModule.productName || selectedModule.vendor || 'Umum'}</span>
                        {selectedModule.category ? <span className="badge badge-neutral">{selectedModule.category}</span> : null}
                      </div>
                      <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                        Default: Qty {selectedModule.defaultQty} · {selectedModule.defaultTerm}
                        {selectedModule.defaultNotes ? ` · ${selectedModule.defaultNotes}` : ''}
                      </div>
                      <div className="meta-stamp" style={{ marginTop: 2 }}>
                        Dibuat: {selectedModule.createdByName || 'System'} · Diubah: {selectedModule.updatedByName || selectedModule.createdByName || 'System'} · {formatDateTimeWib(selectedModule.updatedAt)}
                      </div>
                    </div>
                    <button type="button" className="btn btn-sm" onClick={() => setSelectedModuleId(null)}>Tutup</button>
                  </div>

                  <div className="module-inspector-section">
                    <div className="section-label" style={{ margin: '0 0 4px' }}>Untuk Apa Module Ini</div>
                    <p style={{ margin: 0, fontSize: 13 }}>
                      {selectedModule.description || 'Belum ada penjelasan — Leader Team dapat melengkapi deskripsi module ini.'}
                    </p>
                  </div>

                  <div className="module-inspector-deps">
                    <div>
                      <div className="section-label" style={{ margin: '0 0 6px' }}>Membutuhkan / Terikat ke Module Lain</div>
                      {selectedModule.dependsOn.length === 0 ? (
                        <span className="badge badge-ok">Standalone (tidak terikat module lain)</span>
                      ) : (
                        <div className="chip-list">
                          {selectedModule.dependsOn.map((dep) => {
                            const depInBom = bomCodes.has(dep.code.trim().toLowerCase());
                            return (
                              <button
                                key={dep.id}
                                type="button"
                                className={`dep-chip${depInBom ? ' dep-chip-ok' : ' dep-chip-missing'}`}
                                onClick={() => setSelectedModuleId(dep.id)}
                                title={`Klik untuk melihat detail ${dep.name}`}
                              >
                                <strong>{dep.category || dep.name}</strong>
                                <span className="mono">{dep.code}</span>
                                <span>{depInBom ? '✓ Di BOM' : 'Belum di BOM'}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {selectedModule.requiredBy.length > 0 ? (
                      <div>
                        <div className="section-label" style={{ margin: '0 0 6px' }}>Dibutuhkan oleh Module Lain</div>
                        <div className="chip-list">
                          {selectedModule.requiredBy.map((req) => (
                            <button
                              key={req.id}
                              type="button"
                              className="dep-chip"
                              onClick={() => setSelectedModuleId(req.id)}
                              title={`Klik untuk melihat detail ${req.name}`}
                            >
                              <strong>{req.category || req.name}</strong>
                              <span className="mono">{req.code}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
                    <button
                      type="button"
                      className={selectedMissingDeps.length > 0 ? 'btn btn-sm' : 'btn btn-sm btn-primary'}
                      onClick={() => addSingleModule(selectedModule)}
                    >
                      <IconPlus size={14} /> Tambah ke BOM
                    </button>
                    {selectedMissingDeps.length > 0 ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => addModuleWithDeps(selectedModule)}
                      >
                        <IconPlus size={14} /> Tambah beserta {selectedMissingDeps.length} Module Terkait
                      </button>
                    ) : null}
                    {canManageModules ? (
                      <>
                        <button type="button" className="btn btn-sm" onClick={() => openEditModule(selectedModule)}>
                          Edit Module
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => void handleDeleteModule(selectedModule)}
                        >
                          <IconTrash size={13} /> Hapus
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            {missingDepsSummary.length > 0 ? (
              <div className="banner banner-warn" role="status" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong>Module terkait belum lengkap:</strong>{' '}
                  {missingDepsSummary.map((entry, idx) => (
                    <span key={entry.mod.id}>
                      {idx > 0 ? ', ' : ''}
                      <span className="mono">{entry.mod.code}</span> (dibutuhkan oleh {Array.from(entry.neededBy).join(', ')})
                    </span>
                  ))}
                </div>
                <button type="button" className="btn btn-sm" onClick={addMissingToBom}>
                  <IconPlus size={13} /> Lengkapi {missingDepsSummary.length} Module Terkait
                </button>
              </div>
            ) : null}

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel baris BOM Modules">
              <table className="data-table responsive-table">
                <thead>
                  <tr>
                    <th scope="col">Kode Module</th>
                    <th scope="col">Nama / Deskripsi Module</th>
                    <th scope="col">Produk / Vendor</th>
                    <th scope="col">Kategori</th>
                    <th scope="col">Qty</th>
                    <th scope="col">Durasi</th>
                    <th scope="col">Catatan</th>
                    <th scope="col" />
                  </tr>
                </thead>
                <tbody>
                  {bomItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="muted" style={{ textAlign: 'center', padding: '20px 12px' }}>
                        Belum ada module dipilih. Klik module di katalog atas untuk membaca fungsi &amp; menambahkannya ke BOM.
                      </td>
                    </tr>
                  ) : bomItems.map((item, idx) => (
                    <tr key={idx}>
                      <td data-label="Kode Module"><input className="input mono" style={{ minWidth: 120, minHeight: 30 }} value={item.sku} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, sku: e.target.value } : r)))} /></td>
                      <td data-label="Nama / Deskripsi"><input className="input" style={{ minWidth: 180, minHeight: 30 }} value={item.description} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)))} /></td>
                      <td data-label="Produk / Vendor"><input className="input" style={{ width: 112, minHeight: 30 }} value={item.vendor} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, vendor: e.target.value } : r)))} /></td>
                      <td data-label="Kategori"><input className="input" style={{ width: 96, minHeight: 30 }} value={item.category} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, category: e.target.value } : r)))} /></td>
                      <td data-label="Qty"><input className="input num" type="number" min={1} style={{ width: 72, minHeight: 30 }} value={item.qty} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, qty: Math.max(1, Number(e.target.value) || 1) } : r)))} /></td>
                      <td data-label="Durasi"><input className="input" style={{ width: 96, minHeight: 30 }} value={item.term} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, term: e.target.value } : r)))} /></td>
                      <td data-label="Catatan"><input className="input" style={{ minWidth: 120, minHeight: 30 }} value={item.notes} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, notes: e.target.value } : r)))} /></td>
                      <td>
                        <button type="button" className="btn btn-icon btn-danger" aria-label="Hapus baris module" onClick={() => setBomItems((p) => p.filter((_, i) => i !== idx))}>
                          <IconTrash size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <button type="button" className="btn btn-sm" onClick={addCustomModuleRow}>
                <IconPlus size={14} /> Tambah Baris Module Custom
              </button>
            </div>
            <label className="field">
              <span className="field-label">Catatan Sizing / Asumsi</span>
              <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Bandwidth peak Gbps, jumlah endpoint, retention log, dsb..." />
            </label>
          </div>
        ) : null}

        {tab === 'vm' ? (
          <div className="form-stack">
            <div className="card">
              <div className="form-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
                <label className="field"><span className="field-label">Ref Host vCPU</span><input className="input num" type="number" min={1} value={hostVcpu} onChange={(e) => setHostVcpu(Number(e.target.value) || 0)} /></label>
                <label className="field"><span className="field-label">Ref Host RAM (GB)</span><input className="input num" type="number" min={1} value={hostRamGb} onChange={(e) => setHostRamGb(Number(e.target.value) || 0)} /></label>
                <label className="field"><span className="field-label">Ref Host Disk (GB)</span><input className="input num" type="number" min={1} value={hostDiskGb} onChange={(e) => setHostDiskGb(Number(e.target.value) || 0)} /></label>
                <label className="checkbox-card" style={{ alignSelf: 'end' }}>
                  <input type="checkbox" checked={overhead10} onChange={(e) => setOverhead10(e.target.checked)} />
                  +10% Overhead
                </label>
              </div>
            </div>

            <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
              <div className="kpi">
                <div className="kpi-label">Total vCPU Needed</div>
                <div className="kpi-value">{totalVcpu}</div>
                <div className="kpi-sub" style={{ color: surplusVcpu < 0 ? 'var(--rose)' : 'var(--emerald)' }}>
                  {surplusVcpu >= 0 ? `Surplus +${surplusVcpu}` : `Kurang ${surplusVcpu}`}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Total RAM (GB)</div>
                <div className="kpi-value">{totalRam} GB</div>
                <div className="kpi-sub" style={{ color: surplusRam < 0 ? 'var(--rose)' : 'var(--emerald)' }}>
                  {surplusRam >= 0 ? `Surplus +${surplusRam} GB` : `Kurang ${surplusRam} GB`}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Total Disk (GB)</div>
                <div className="kpi-value">{totalDisk} GB</div>
                <div className="kpi-sub" style={{ color: surplusDisk < 0 ? 'var(--rose)' : 'var(--emerald)' }}>
                  {surplusDisk >= 0 ? `Surplus +${surplusDisk} GB` : `Kurang ${surplusDisk} GB`}
                </div>
              </div>
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel baris VM">
              <table className="data-table responsive-table">
                <thead><tr><th scope="col">Appliance / VM</th><th scope="col">vCPU</th><th scope="col">RAM (GB)</th><th scope="col">Disk (GB)</th><th scope="col">Qty</th><th scope="col" /></tr></thead>
                <tbody>
                  {vmRows.map((row, idx) => (
                    <tr key={idx}>
                      <td><input className="input" style={{ minHeight: 30 }} value={row.name} onChange={(e) => setVmRows((p) => p.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))} /></td>
                      <td><input className="input num" type="number" min={1} style={{ width: 78, minHeight: 30 }} value={row.vcpu} onChange={(e) => setVmRows((p) => p.map((r, i) => (i === idx ? { ...r, vcpu: Number(e.target.value) || 0 } : r)))} /></td>
                      <td><input className="input num" type="number" min={1} style={{ width: 90, minHeight: 30 }} value={row.ramGb} onChange={(e) => setVmRows((p) => p.map((r, i) => (i === idx ? { ...r, ramGb: Number(e.target.value) || 0 } : r)))} /></td>
                      <td><input className="input num" type="number" min={1} style={{ width: 100, minHeight: 30 }} value={row.diskGb} onChange={(e) => setVmRows((p) => p.map((r, i) => (i === idx ? { ...r, diskGb: Number(e.target.value) || 0 } : r)))} /></td>
                      <td><input className="input num" type="number" min={1} style={{ width: 72, minHeight: 30 }} value={row.qty} onChange={(e) => setVmRows((p) => p.map((r, i) => (i === idx ? { ...r, qty: Math.max(1, Number(e.target.value) || 1) } : r)))} /></td>
                      <td><button type="button" className="btn btn-icon btn-danger" aria-label="Hapus baris VM" onClick={() => setVmRows((p) => p.filter((_, i) => i !== idx))}><IconTrash size={14} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <button type="button" className="btn btn-sm" onClick={() => setVmRows((p) => [...p, { name: 'VM Appliance', vcpu: 4, ramGb: 16, diskGb: 250, qty: 1 }])}>
                <IconPlus size={14} /> Tambah Baris VM
              </button>
            </div>
          </div>
        ) : null}
      </form>

      {tab === 'saved' ? (
        <div className="list-stack">
          {quotes.length === 0 ? (
            <div className="empty-state">Belum ada BOM / Sizing quote tersimpan.</div>
          ) : quotes.map((q) => (
            <div key={q.id} className="list-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div>
                  <strong>{q.title}</strong>{' '}
                  <span className="mono muted">{q.code}</span>{' '}
                  <span className="badge badge-neutral">v{q.versionNum}</span>{' '}
                  {q.isPrimary ? <span className="badge badge-ok">Primary</span> : null}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {q.productName || 'Multi-produk'} · {q.bomItems.length} module
                  {q.projectCode ? ` · ${q.projectCode}` : ' · Standalone'} · dibuat {q.creatorName || '—'} · diubah {q.updatedByName || q.creatorName || '—'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {q.projectId ? (
                  <button type="button" className="btn btn-sm" onClick={() => onOpenProject(q.projectId!)}>Buka Project</button>
                ) : null}
                <button type="button" className="btn btn-sm" onClick={() => loadQuote(q)}>Muat</button>
                <button type="button" className="btn btn-sm" onClick={() => exportBomCsv(`${q.code}-${q.title}`, q.bomItems)}>CSV</button>
                <button type="button" className="btn btn-icon btn-danger" aria-label="Hapus quote" onClick={() => {
                  if (!window.confirm('Hapus quote ini?')) return;
                  void api.deleteSizingQuote(q.id).then(onRefresh);
                }}>
                  <IconTrash size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <ModalDialog
        open={modModalOpen}
        title={editingMod ? `Edit Module — ${editingMod.code}` : 'Tambah Module ke Katalog'}
        onClose={() => setModModalOpen(false)}
      >
        <form onSubmit={handleSaveModule}>
          <div className="dialog-body form-stack">
            {modError ? <div className="banner banner-error" role="alert">{modError}</div> : null}

            <div className="form-grid">
              <label className="field">
                <span className="field-label">Produk</span>
                <select
                  className="select"
                  value={mProductId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setMProductId(nextId);
                    const found = products.find((p) => p.id === nextId);
                    if (found && !mVendor.trim()) setMVendor(found.vendor || found.name);
                  }}
                >
                  <option value="">Lainnya / Custom</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Vendor / Brand</span>
                <input className="input" value={mVendor} onChange={(e) => setMVendor(e.target.value)} placeholder="Contoh: ExtraHop / CrowdStrike" />
              </label>
              <label className="field">
                <span className="field-label">Kode Module</span>
                <input className="input mono" required minLength={2} value={mCode} onChange={(e) => setMCode(e.target.value)} placeholder="Contoh: EH-RX360-NDR" />
              </label>
              <label className="field">
                <span className="field-label">Kategori Singkat</span>
                <input className="input" value={mCategory} onChange={(e) => setMCategory(e.target.value)} placeholder="Contoh: NDR / Endpoint / Cloud" />
              </label>
            </div>

            <label className="field">
              <span className="field-label">Nama Module</span>
              <input className="input" required minLength={2} value={mName} onChange={(e) => setMName(e.target.value)} placeholder="Contoh: Reveal(x) 360 NDR" />
            </label>

            <label className="field">
              <span className="field-label">Penjelasan / Untuk Apa Module Ini</span>
              <textarea
                className="textarea"
                rows={3}
                value={mDescription}
                onChange={(e) => setMDescription(e.target.value)}
                placeholder="Jelaskan fungsi utama module agar anggota tim langsung paham kegunaannya saat mengklik..."
              />
            </label>

            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
              <label className="field">
                <span className="field-label">Default Qty</span>
                <input className="input num" type="number" min={1} value={mDefaultQty} onChange={(e) => setMDefaultQty(Math.max(1, Number(e.target.value) || 1))} />
              </label>
              <label className="field">
                <span className="field-label">Default Durasi</span>
                <input className="input" value={mDefaultTerm} onChange={(e) => setMDefaultTerm(e.target.value)} placeholder="12 bulan" />
              </label>
              <label className="field">
                <span className="field-label">Catatan Default</span>
                <input className="input" value={mDefaultNotes} onChange={(e) => setMDefaultNotes(e.target.value)} placeholder="per endpoint / add-on" />
              </label>
            </div>

            <div className="field">
              <span className="field-label">Terikat / Membutuhkan Module Lain (opsional)</span>
              {candidateDeps.length === 0 ? (
                <p className="muted" style={{ margin: 0, fontSize: 12 }}>Belum ada module lain yang bisa dijadikan prasyarat.</p>
              ) : (
                <div className="checkbox-grid">
                  {candidateDeps.map((cand) => {
                    const checked = mDepIds.includes(cand.id);
                    return (
                      <label key={cand.id} className="checkbox-card">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setMDepIds((prev) =>
                              checked ? prev.filter((id) => id !== cand.id) : [...prev, cand.id]
                            )
                          }
                        />
                        <span>
                          <strong>{cand.category || cand.name}</strong>{' '}
                          <span className="mono muted" style={{ fontSize: 11 }}>{cand.code}</span>
                          <div className="muted" style={{ fontSize: 11 }}>{cand.productName || cand.vendor}</div>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setModModalOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={modBusy}>
              {modBusy ? 'Menyimpan...' : editingMod ? 'Simpan Perubahan' : 'Tambah Module'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
