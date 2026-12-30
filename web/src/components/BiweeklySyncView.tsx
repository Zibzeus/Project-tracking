import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { formatShortDate, isLeaderOrAdmin, type Project, type SyncMeeting, type User } from '../types';
import { IconPlus, IconSparkles, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface BiweeklySyncViewProps {
  user: User;
  users: User[];
  projects: Project[];
  meetings: SyncMeeting[];
  onRefresh: () => void;
}

export function BiweeklySyncView({ user, users, projects, meetings, onRefresh }: BiweeklySyncViewProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [meetingDate, setMeetingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [deckUrl, setDeckUrl] = useState('');
  const [summary, setSummary] = useState('');

  const [itemTextMap, setItemTextMap] = useState<Record<string, string>>({});
  const [itemOwnerMap, setItemOwnerMap] = useState<Record<string, string>>({});
  const [itemDueMap, setItemDueMap] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleCreateMeeting(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createSyncMeeting({ title, meetingDate, deckUrl, summary });
      setCreateOpen(false);
      setTitle('');
      setDeckUrl('');
      setSummary('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat catatan rapat.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddActionItem(meetingId: string) {
    const text = (itemTextMap[meetingId] || '').trim();
    if (!text) return;
    setError(null);
    try {
      await api.addSyncItem(meetingId, {
        title: text,
        ownerId: itemOwnerMap[meetingId] || null,
        dueDate: itemDueMap[meetingId] || null,
      });
      setItemTextMap((p) => ({ ...p, [meetingId]: '' }));
      setItemDueMap((p) => ({ ...p, [meetingId]: '' }));
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah action item.');
    }
  }

  async function handleImportMonday(meetingId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.importMondayToMeeting(meetingId);
      setNotice(`${res.importedCount} item dari Monday Take Notes AI berhasil diimpor.`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengimpor Monday Take Notes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Biweekly Sync Hub">
      <div className="page-header">
        <div>
          <h1 className="page-title">Biweekly Sync Hub</h1>
          <p className="page-subtitle">Arsip rapat rutin tim &amp; Action Items yang dapat langsung diimpor dari Monday Take Notes AI.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setError(null); setCreateOpen(true); }}>
          <IconPlus size={15} />
          New Sync Meeting
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      {meetings.length === 0 ? (
        <div className="empty-state">
          <p style={{ margin: '0 0 12px' }}>Belum ada catatan rapat sync. Buat rapat pertama lalu impor catatan Senin dari AI Advisor.</p>
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>Buat Sync Meeting</button>
        </div>
      ) : (
        <div className="form-stack">
          {meetings.map((m) => (
            <article key={m.id} className="card form-stack">
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">{m.title}</h2>
                  <div className="card-meta">
                    {formatShortDate(m.meetingDate)} · {m.openCount} open, {m.doneCount} done · dibuat {m.creatorName}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleImportMonday(m.id)}>
                    <IconSparkles size={14} /> Impor Monday AI
                  </button>
                  {m.deckUrl ? (
                    <a href={m.deckUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm" style={{ textDecoration: 'none' }}>
                      Deck ↗
                    </a>
                  ) : null}
                  {(isLeaderOrAdmin(user) || m.createdBy === user.id) ? (
                    <button type="button" className="btn btn-icon btn-danger" aria-label={`Hapus ${m.title}`} onClick={() => {
                      if (!window.confirm(`Hapus rapat "${m.title}"?`)) return;
                      void api.deleteSyncMeeting(m.id).then(onRefresh);
                    }}>
                      <IconTrash size={14} />
                    </button>
                  ) : null}
                </div>
              </div>

              {m.summary ? <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{m.summary}</p> : null}

              <details open>
                <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
                  Action Items &amp; Follow-Ups ({m.openCount} open, {m.doneCount} done)
                </summary>
                <ul className="checklist">
                  {m.items.map((item) => (
                    <li key={item.id} className="checklist-item">
                      <input
                        type="checkbox"
                        checked={item.isDone}
                        onChange={(e) => void api.updateSyncItem(m.id, item.id, { isDone: e.target.checked }).then(onRefresh)}
                      />
                      <div style={{ flex: 1 }}>
                        <div className={item.isDone ? 'checklist-done' : undefined}>{item.title}</div>
                        <div className="chip-list" style={{ marginTop: 4 }}>
                          {item.ownerName ? <span className="badge badge-blue">{item.ownerName}</span> : null}
                          {item.projectCode ? <span className="badge badge-accent">{item.projectCode}</span> : null}
                          {item.dueDate ? (
                            <span className={item.isOverdue ? 'badge badge-danger' : 'badge badge-neutral'}>
                              {item.isOverdue ? 'Overdue · ' : 'Due '}{formatShortDate(item.dueDate)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <button type="button" className="btn btn-icon btn-danger" aria-label="Hapus item" onClick={() => void api.deleteSyncItem(m.id, item.id).then(onRefresh)}>
                        <IconTrash size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                  <input
                    className="input"
                    style={{ flex: 2, minWidth: 180, minHeight: 32 }}
                    placeholder="Tambah action item baru..."
                    value={itemTextMap[m.id] || ''}
                    onChange={(e) => setItemTextMap((p) => ({ ...p, [m.id]: e.target.value }))}
                  />
                  <select
                    className="select"
                    style={{ flex: 1, minWidth: 130, minHeight: 32 }}
                    value={itemOwnerMap[m.id] || ''}
                    onChange={(e) => setItemOwnerMap((p) => ({ ...p, [m.id]: e.target.value }))}
                  >
                    <option value="">Owner...</option>
                    {users.filter((u) => u.isActive).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                  <input
                    className="input"
                    type="date"
                    style={{ width: 150, minHeight: 32 }}
                    value={itemDueMap[m.id] || ''}
                    onChange={(e) => setItemDueMap((p) => ({ ...p, [m.id]: e.target.value }))}
                  />
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleAddActionItem(m.id)}>Tambah</button>
                </div>
              </details>
            </article>
          ))}
        </div>
      )}

      <ModalDialog open={createOpen} title="Buat Sync Meeting Baru" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateMeeting}>
          <div className="dialog-body form-stack">
            <label className="field"><span className="field-label">Judul Rapat</span><input className="input" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Biweekly SE Sync — Week 1 Jan" /></label>
            <div className="form-grid">
              <label className="field"><span className="field-label">Tanggal Rapat</span><input className="input" type="date" required value={meetingDate} onChange={(e) => setMeetingDate(e.target.value)} /></label>
              <label className="field"><span className="field-label">Link Deck Presentasi (opsional)</span><input className="input" type="url" value={deckUrl} onChange={(e) => setDeckUrl(e.target.value)} placeholder="https://..." /></label>
            </div>
            <label className="field"><span className="field-label">Ringkasan Rapat</span><textarea className="textarea" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Poin diskusi utama, blocker tim, keputusan..." /></label>
            {projects.length > 0 ? <p className="muted" style={{ fontSize: 11.5, margin: 0 }}>Tips: setelah dibuat, gunakan tombol &ldquo;Impor Monday AI&rdquo; untuk menarik daftar checklist mingguan dari AI Advisor.</p> : null}
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan Rapat</button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
