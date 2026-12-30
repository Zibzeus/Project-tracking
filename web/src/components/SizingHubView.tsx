import { type FormEvent, useState } from 'react';
import { api } from '../api';
import {
  type BomSkuItem,
  type ProductItem,
  type Project,
  type SizingQuote,
  VENDOR_SKU_PRESETS,
  type VmRow,
} from '../types';
import { IconDownload, IconPlus, IconTrash } from './Icons';

interface SizingHubViewProps {
  projects: Project[];
  products: ProductItem[];
  quotes: SizingQuote[];
  onRefresh: () => void;
  onOpenProject: (projectId: string) => void;
}

export function exportBomCsv(title: string, items: BomSkuItem[]) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['SKU', 'Deskripsi', 'Vendor', 'Kategori', 'Qty', 'Durasi', 'Catatan'].map(esc).join(','),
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

export function SizingHubView({ projects, products, quotes, onRefresh, onOpenProject }: SizingHubViewProps) {
  const [tab, setTab] = useState<'bom' | 'vm' | 'saved'>('bom');
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState('');
  const [productId, setProductId] = useState('');
  const [isPrimary, setIsPrimary] = useState(true);
  const [notes, setNotes] = useState('');

  const [bomItems, setBomItems] = useState<BomSkuItem[]>([
    { sku: 'EH-RX360-NDR', description: 'Reveal(x) 360 NDR Module', vendor: 'ExtraHop', category: 'NDR', qty: 1, term: '12 bulan', notes: '' },
  ]);

  const [overhead10, setOverhead10] = useState(true);
  const [hostVcpu, setHostVcpu] = useState(32);
  const [hostRamGb, setHostRamGb] = useState(128);
  const [hostDiskGb, setHostDiskGb] = useState(4000);
  const [vmRows, setVmRows] = useState<VmRow[]>([
    { name: 'ExtraHop EDA Virtual Sensor', vcpu: 8, ramGb: 32, diskGb: 500, qty: 1 },
  ]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const factor = overhead10 ? 1.1 : 1.0;
  const totalVcpu = Math.ceil(vmRows.reduce((s, r) => s + r.vcpu * r.qty, 0) * factor);
  const totalRam = Math.ceil(vmRows.reduce((s, r) => s + r.ramGb * r.qty, 0) * factor);
  const totalDisk = Math.ceil(vmRows.reduce((s, r) => s + r.diskGb * r.qty, 0) * factor);

  const surplusVcpu = hostVcpu - totalVcpu;
  const surplusRam = hostRamGb - totalRam;
  const surplusDisk = hostDiskGb - totalDisk;

  function addPreset(item: BomSkuItem) {
    setBomItems((prev) => [...prev, { ...item }]);
  }

  function addCustomSku() {
    setBomItems((prev) => [...prev, { sku: '', description: '', vendor: '', category: '', qty: 1, term: '12 bulan', notes: '' }]);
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

  return (
    <section aria-label="BOM & VM Sizing">
      <div className="page-header">
        <div>
          <h1 className="page-title">BOM &amp; VM Sizing</h1>
          <p className="page-subtitle">Builder SKU multi-produk (preset siap pakai ExtraHop &amp; CrowdStrike) + kalkulator kapasitas VM &amp; simpan versi ke project.</p>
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
          <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'bom'} onClick={() => setTab('bom')}>BOM SKU Builder ({bomItems.length})</button>
          <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'vm'} onClick={() => setTab('vm')}>VM &amp; Host Calculator</button>
          <button type="button" role="tab" className="tab-btn" aria-selected={tab === 'saved'} onClick={() => setTab('saved')}>Saved Quotes ({quotes.length})</button>
        </div>

        {tab === 'bom' ? (
          <div className="form-stack">
            <div className="card">
              <div className="section-label" style={{ marginTop: 0 }}>Preset Cepat SKU ExtraHop</div>
              <div className="chip-list" style={{ marginBottom: 10 }}>
                {VENDOR_SKU_PRESETS.ExtraHop.map((item) => (
                  <button key={item.sku} type="button" className="pill-btn" onClick={() => addPreset(item)}>
                    + {item.category} ({item.sku})
                  </button>
                ))}
              </div>
              <div className="section-label">Preset Cepat SKU CrowdStrike</div>
              <div className="chip-list">
                {VENDOR_SKU_PRESETS.CrowdStrike.map((item) => (
                  <button key={item.sku} type="button" className="pill-btn" onClick={() => addPreset(item)}>
                    + {item.category} ({item.sku})
                  </button>
                ))}
              </div>
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel baris BOM SKU">
              <table className="data-table responsive-table">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Deskripsi</th>
                    <th scope="col">Vendor</th>
                    <th scope="col">Kategori</th>
                    <th scope="col">Qty</th>
                    <th scope="col">Durasi</th>
                    <th scope="col">Catatan</th>
                    <th scope="col" />
                  </tr>
                </thead>
                <tbody>
                  {bomItems.map((item, idx) => (
                    <tr key={idx}>
                      <td data-label="SKU"><input className="input mono" style={{ minWidth: 120, minHeight: 30 }} value={item.sku} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, sku: e.target.value } : r)))} /></td>
                      <td data-label="Deskripsi"><input className="input" style={{ minWidth: 180, minHeight: 30 }} value={item.description} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)))} /></td>
                      <td data-label="Vendor"><input className="input" style={{ width: 108, minHeight: 30 }} value={item.vendor} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, vendor: e.target.value } : r)))} /></td>
                      <td data-label="Kategori"><input className="input" style={{ width: 96, minHeight: 30 }} value={item.category} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, category: e.target.value } : r)))} /></td>
                      <td data-label="Qty"><input className="input num" type="number" min={1} style={{ width: 72, minHeight: 30 }} value={item.qty} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, qty: Math.max(1, Number(e.target.value) || 1) } : r)))} /></td>
                      <td data-label="Durasi"><input className="input" style={{ width: 96, minHeight: 30 }} value={item.term} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, term: e.target.value } : r)))} /></td>
                      <td data-label="Catatan"><input className="input" style={{ minWidth: 120, minHeight: 30 }} value={item.notes} onChange={(e) => setBomItems((p) => p.map((r, i) => (i === idx ? { ...r, notes: e.target.value } : r)))} /></td>
                      <td>
                        <button type="button" className="btn btn-icon btn-danger" aria-label="Hapus baris SKU" onClick={() => setBomItems((p) => p.filter((_, i) => i !== idx))}>
                          <IconTrash size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <button type="button" className="btn btn-sm" onClick={addCustomSku}>
                <IconPlus size={14} /> Tambah Baris SKU Custom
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
                      <td><button type="button" className="btn btn-icon btn-danger" onClick={() => setVmRows((p) => p.filter((_, i) => i !== idx))}><IconTrash size={14} /></button></td>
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
                  {q.productName || 'Multi-produk'} · {q.bomItems.length} baris SKU
                  {q.projectCode ? ` · ${q.projectCode}` : ' · Standalone'} · oleh {q.creatorName}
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
    </section>
  );
}
