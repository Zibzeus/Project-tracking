import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../api';
import {
  formatBytes,
  isLeaderOrAdmin,
  type ProductItem,
  type ShowcaseItem,
  type User,
} from '../types';
import { IconDownload, IconFile, IconPlus, IconTrash, IconUpload } from './Icons';
import { ModalDialog } from './ModalDialog';

interface ContentShowcaseViewProps {
  user: User;
  products: ProductItem[];
  items: ShowcaseItem[];
  onRefresh: () => void;
}

const PREVIEWABLE_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain']);

export function ContentShowcaseView({ user, products, items, onRefresh }: ContentShowcaseViewProps) {
  const [kindFilter, setKindFilter] = useState<'all' | 'file' | 'link'>('all');
  const [productFilter, setProductFilter] = useState('');
  const [search, setSearch] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [productId, setProductId] = useState('');
  const [tags, setTags] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const [preview, setPreview] = useState<{ item: ShowcaseItem; url?: string; html?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (kindFilter !== 'all' && it.kind !== kindFilter) return false;
      if (productFilter && it.productId !== productFilter) return false;
      if (q && !(it.title.toLowerCase().includes(q) || it.tags.toLowerCase().includes(q) || it.description.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [items, kindFilter, productFilter, search]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'link') {
        await api.createShowcaseLink({ title, description, productId: productId || null, tags, externalUrl });
      } else {
        if (!uploadFile) throw new Error('Pilih file untuk diunggah.');
        setUploadPct(0);
        await api.uploadShowcaseChunked(uploadFile, { title: title || uploadFile.name, description, productId: productId || null, tags }, setUploadPct);
      }
      setAddOpen(false);
      setTitle('');
      setDescription('');
      setTags('');
      setExternalUrl('');
      setUploadFile(null);
      setUploadPct(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan materi.');
    } finally {
      setBusy(false);
      setUploadPct(null);
    }
  }

  async function handlePreview(item: ShowcaseItem) {
    setError(null);
    try {
      if (item.mimeType === 'text/html' || item.originalName.toLowerCase().endsWith('.html')) {
        const blob = await api.fetchShowcaseBlob(item.id, false);
        setPreview({ item, html: await blob.text() });
        return;
      }
      const blob = await api.fetchShowcaseBlob(item.id, true);
      setPreview({ item, url: URL.createObjectURL(blob) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka pratinjau.');
    }
  }

  async function handleDownload(item: ShowcaseItem) {
    try {
      const blob = await api.fetchShowcaseBlob(item.id, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.originalName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunduh file.');
    }
  }

  return (
    <section aria-label="Content Showcase">
      <div className="page-header">
        <div>
          <h1 className="page-title">Content Showcase</h1>
          <p className="page-subtitle">Katalog deck presentasi, datasheet, demo HTML, dan tautan eksternal untuk customer (CrowdStrike, ExtraHop, dll).</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setError(null); setAddOpen(true); }}>
          <IconPlus size={15} />
          Tambah Materi
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

      <div className="toolbar">
        <button type="button" className="pill-btn" aria-pressed={kindFilter === 'all'} onClick={() => setKindFilter('all')}>All ({items.length})</button>
        <button type="button" className="pill-btn" aria-pressed={kindFilter === 'file'} onClick={() => setKindFilter('file')}>Dokumen Lokal</button>
        <button type="button" className="pill-btn" aria-pressed={kindFilter === 'link'} onClick={() => setKindFilter('link')}>External Links</button>
        <select className="select" style={{ maxWidth: 180 }} value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
          <option value="">Semua Produk</option>
          {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
        </select>
        <input className="input" style={{ maxWidth: 240 }} type="search" placeholder="Cari judul atau tag..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">Belum ada materi showcase. Upload PDF/PPTX/HTML atau tambahkan link SharePoint/Drive/Video.</div>
      ) : (
        <div className="product-grid">
          {filtered.map((item) => {
            const isHtml = item.mimeType === 'text/html' || item.originalName.toLowerCase().endsWith('.html');
            const canPreview = item.kind === 'file' && (PREVIEWABLE_MIMES.has(item.mimeType) || isHtml);
            return (
              <article key={item.id} className="card form-stack">
                <div className="card-header" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <IconFile size={17} />
                    <div>
                      <h2 className="card-title">{item.title}</h2>
                      <div className="card-meta">
                        {item.kind === 'link' ? 'External Link' : `${formatBytes(item.sizeBytes)} · ${item.originalName}`}
                        {item.productName ? ` · ${item.productName}` : ''}
                      </div>
                    </div>
                  </div>
                  <span className={item.kind === 'link' ? 'badge badge-blue' : 'badge badge-accent'}>
                    {item.kind === 'link' ? 'Link' : 'File'}
                  </span>
                </div>
                {item.description ? <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>{item.description}</p> : null}
                {item.tags ? (
                  <div className="chip-list">
                    {item.tags.split(',').map((t) => t.trim()).filter(Boolean).map((tag) => (
                      <span key={tag} className="badge badge-neutral">{tag}</span>
                    ))}
                  </div>
                ) : null}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 'auto' }}>
                  {item.kind === 'link' ? (
                    <a href={item.externalUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm" style={{ textDecoration: 'none' }}>
                      Buka Dokumen ↗
                    </a>
                  ) : (
                    <>
                      {canPreview ? <button type="button" className="btn btn-primary btn-sm" onClick={() => void handlePreview(item)}>Present / Preview</button> : null}
                      <button type="button" className="btn btn-sm" onClick={() => void handleDownload(item)}>
                        <IconDownload size={14} /> Unduh
                      </button>
                    </>
                  )}
                  {(isLeaderOrAdmin(user) || item.uploadedBy === user.id) ? (
                    <button type="button" className="btn btn-icon btn-danger" style={{ marginInlineStart: 'auto' }} aria-label={`Hapus ${item.title}`} onClick={() => {
                      if (!window.confirm(`Hapus "${item.title}"?`)) return;
                      void api.deleteShowcase(item.id).then(onRefresh);
                    }}>
                      <IconTrash size={14} />
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ModalDialog open={addOpen} title="Tambah Materi Showcase" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleSubmit}>
          <div className="dialog-body form-stack">
            {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className={mode === 'file' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setMode('file')}>Upload File Lokal</button>
              <button type="button" className={mode === 'link' ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setMode('link')}>External Link</button>
            </div>
            <label className="field"><span className="field-label">Judul Materi</span><input className="input" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: CrowdStrike Falcon Executive Deck" /></label>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Produk</span>
                <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">Umum</option>
                  {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
              <label className="field"><span className="field-label">Tag (pisahkan koma)</span><input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="deck, pdf, banking" /></label>
            </div>
            {mode === 'link' ? (
              <label className="field"><span className="field-label">URL Dokumen (Drive / SharePoint / Web)</span><input className="input" type="url" required value={externalUrl} onChange={(e) => setExternalUrl(e.target.value)} placeholder="https://..." /></label>
            ) : (
              <div className="field">
                <span className="field-label">File (PDF, PPTX, HTML, Gambar — tanpa batas ukuran)</span>
                <label className="btn" style={{ alignSelf: 'flex-start' }}>
                  <IconUpload size={15} /> {uploadFile ? uploadFile.name : 'Pilih File'}
                  <input type="file" className="sr-only" onChange={(e) => setUploadFile(e.target.files?.[0] || null)} />
                </label>
                {uploadPct !== null ? (
                  <div className="progress-track" style={{ marginTop: 6 }}><div className="progress-fill" style={{ width: `${uploadPct}%` }} /></div>
                ) : null}
              </div>
            )}
            <label className="field"><span className="field-label">Deskripsi</span><textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setAddOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan'}</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(preview)}
        title={preview ? preview.item.title : 'Preview'}
        onClose={() => {
          if (preview?.url) URL.revokeObjectURL(preview.url);
          setPreview(null);
        }}
        wide
      >
        <div className="dialog-body">
          {preview?.html !== undefined ? (
            <iframe sandbox="" srcDoc={preview.html} title={preview.item.title} style={{ width: '100%', height: '72vh', border: '1px solid var(--border)', borderRadius: 8, background: '#fff' }} />
          ) : preview?.url ? (
            preview.item.mimeType.startsWith('image/') ? (
              <img src={preview.url} alt={preview.item.title} style={{ maxWidth: '100%', display: 'block', margin: '0 auto', borderRadius: 8 }} />
            ) : (
              <iframe src={preview.url} title={preview.item.title} style={{ width: '100%', height: '72vh', border: '1px solid var(--border)', borderRadius: 8 }} />
            )
          ) : null}
        </div>
      </ModalDialog>
    </section>
  );
}
