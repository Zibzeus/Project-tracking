import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  type AuditLogItem,
  formatDateTimeWib,
  isLeaderOrAdmin,
  type User,
} from '../types';

interface AuditLogViewProps {
  user: User;
  users: User[];
  onOpenProject: (projectId: string) => void;
}

export function AuditLogView({ user, users, onOpenProject }: AuditLogViewProps) {
  const allowed = isLeaderOrAdmin(user);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [entityType, setEntityType] = useState('');
  const [actorId, setActorId] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!allowed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAuditLogs(
        {
          entityType: entityType || undefined,
          actorId: actorId || undefined,
          q: query.trim() || undefined,
          limit: 150,
        },
        signal
      );
      setLogs(res.logs);
      setTotal(res.total);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Gagal memuat Audit Log.');
    } finally {
      setLoading(false);
    }
  }, [allowed, entityType, actorId, query]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), query ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, query]);

  if (!allowed) {
    return (
      <section aria-label="Audit Log">
        <div className="empty-state">Halaman Audit Log global hanya dapat diakses oleh Leader Team dan Administrator.</div>
      </section>
    );
  }

  return (
    <section aria-label="Audit Log Global">
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit Log</h1>
          <p className="page-subtitle">
            Rekam jejak lintas modul: siapa yang membuat, memperbarui, mengunggah, atau menghapus data beserta nilai lama → baru.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

      <div className="toolbar">
        <input
          type="search"
          className="input"
          style={{ maxWidth: 260 }}
          placeholder="Cari item, actor, ringkasan..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select className="select" style={{ width: 170 }} value={entityType} onChange={(e) => setEntityType(e.target.value)}>
          <option value="">Semua Modul</option>
          {Object.entries(AUDIT_ENTITY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <select className="select" style={{ width: 190 }} value={actorId} onChange={(e) => setActorId(e.target.value)}>
          <option value="">Semua Anggota</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>{u.name}</option>
          ))}
        </select>
        <span className="muted num" style={{ marginInlineStart: 'auto', fontSize: 12 }}>
          Menampilkan {logs.length} dari {total} catatan
        </span>
      </div>

      {logs.length === 0 && !loading ? (
        <div className="empty-state">Belum ada catatan perubahan sesuai filter ini.</div>
      ) : (
        <div className="list-stack">
          {logs.map((entry) => {
            const actionMeta = AUDIT_ACTION_LABELS[entry.action] || { label: entry.action, cls: 'badge badge-neutral' };
            return (
              <div key={entry.id} className="card" style={{ padding: '11px 14px' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7, fontSize: 12 }}>
                  <span className="muted num">{formatDateTimeWib(entry.createdAt)}</span>
                  <span className="badge badge-neutral">{entry.actorName}</span>
                  <span className="badge badge-blue">{AUDIT_ENTITY_LABELS[entry.entityType] || entry.entityType}</span>
                  <span className={actionMeta.cls}>{actionMeta.label}</span>
                  {entry.entityType === 'project' && entry.action !== 'deleted' ? (
                    <button
                      type="button"
                      className="link-inline"
                      onClick={() => onOpenProject(entry.entityId)}
                    >
                      {entry.entityLabel || entry.entityId}
                    </button>
                  ) : (
                    <strong>{entry.entityLabel || entry.entityId}</strong>
                  )}
                </div>
                {entry.summary ? (
                  <p style={{ margin: '6px 0 0', fontSize: 12.5 }}>{entry.summary}</p>
                ) : null}
                {entry.changes.length > 0 ? (
                  <div className="chip-list" style={{ marginTop: 7 }}>
                    {entry.changes.map((c, idx) => (
                      <span key={`${c.field}-${idx}`} className="audit-diff-pill">
                        <strong>{c.label}:</strong>{' '}
                        <span className="muted">{c.from}</span> → <span>{c.to}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
