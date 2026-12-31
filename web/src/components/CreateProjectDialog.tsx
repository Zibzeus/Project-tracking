import { type FormEvent, useState } from 'react';
import { api } from '../api';
import {
  CONTACT_ROLE_LABELS,
  PRIORITIES,
  PRIORITY_LABELS,
  type ProductItem,
  type ProjectPriority,
  type ProjectStage,
  type ProjectStatus,
  type ProjectTrack,
  STAGE_LABELS,
  stagesForTrack,
  type StakeholderContact,
  STATUS_LABELS,
  STATUSES,
  type User,
} from '../types';
import { ModalDialog } from './ModalDialog';

interface CreateProjectDialogProps {
  open: boolean;
  defaultTrack: ProjectTrack;
  user: User;
  users: User[];
  products: ProductItem[];
  contacts: StakeholderContact[];
  onClose: () => void;
  onCreated: (projectId: string) => void;
}

export function CreateProjectDialog({
  open,
  defaultTrack,
  user,
  users,
  products,
  contacts,
  onClose,
  onCreated,
}: CreateProjectDialogProps) {
  const [track, setTrack] = useState<ProjectTrack>(defaultTrack);
  const [stage, setStage] = useState<ProjectStage>(defaultTrack === 'postsales' ? 'kickoff_handover' : 'discovery');
  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [description, setDescription] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [status, setStatus] = useState<ProjectStatus>('in_progress');
  const [priority, setPriority] = useState<ProjectPriority>('medium');
  const [targetDate, setTargetDate] = useState('');
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [pmContactId, setPmContactId] = useState('');
  const [selectedPrincipals, setSelectedPrincipals] = useState<string[]>([]);
  const [extraMemberId, setExtraMemberId] = useState('');
  const [extraMemberRole, setExtraMemberRole] = useState<'pic' | 'sub_pic'>('sub_pic');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleTrackChange(nextTrack: ProjectTrack) {
    setTrack(nextTrack);
    setStage(nextTrack === 'postsales' ? 'kickoff_handover' : 'discovery');
  }

  function toggleProduct(id: string) {
    setSelectedProducts((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  function reset() {
    setTrack(defaultTrack);
    setStage(defaultTrack === 'postsales' ? 'kickoff_handover' : 'discovery');
    setTitle('');
    setClientName('');
    setPartnerName('');
    setDescription('');
    setNextAction('');
    setStatus('in_progress');
    setPriority('medium');
    setTargetDate('');
    setSelectedProducts([]);
    setPmContactId('');
    setSelectedPrincipals([]);
    setExtraMemberId('');
    setExtraMemberRole('sub_pic');
    setError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const members: Array<{ userId: string; assignmentRole: 'pic' | 'sub_pic' }> = [
        { userId: user.id, assignmentRole: 'pic' },
      ];
      if (extraMemberId && extraMemberId !== user.id) {
        members.push({ userId: extraMemberId, assignmentRole: extraMemberRole });
      }
      const res = await api.createProject({
        title,
        clientName,
        partnerName,
        description,
        track,
        stage,
        status,
        priority,
        progress: 0,
        nextAction,
        productIds: selectedProducts,
        pmContactId: pmContactId || null,
        principalIds: selectedPrincipals,
        targetDate: targetDate || null,
        members,
        assignSelf: true,
      });
      reset();
      onClose();
      onCreated(res.project.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat project.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalDialog
      open={open}
      title={track === 'postsales' ? 'Tambah Deployment Post-Sales' : 'New Opportunity (Presales)'}
      onClose={() => {
        reset();
        onClose();
      }}
      wide
    >
      <form onSubmit={handleSubmit}>
        <div className="dialog-body form-stack">
          {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

          <div className="form-grid">
            <label className="field">
              <span className="field-label">Track</span>
              <select className="select" value={track} onChange={(e) => handleTrackChange(e.target.value as ProjectTrack)}>
                <option value="presales">Presales Pipeline</option>
                <option value="postsales">Post-Sales / Delivery</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Stage</span>
              <select className="select" value={stage} onChange={(e) => setStage(e.target.value as ProjectStage)}>
                {stagesForTrack(track).map((s) => (
                  <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="field">
            <span className="field-label">Judul Project / Opportunity</span>
            <input
              className="input"
              required
              minLength={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Refresh Firewall Core DC Jakarta"
            />
          </label>

          <div className="form-grid">
            <label className="field">
              <span className="field-label">End-Customer</span>
              <input
                className="input"
                required
                minLength={2}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Contoh: PT Bank Nusantara"
              />
            </label>
            <label className="field">
              <span className="field-label">Partner / Reseller (opsional)</span>
              <input
                className="input"
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                placeholder="Contoh: PT Mitra Integrasi"
              />
            </label>
          </div>

          <div className="form-grid">
            <label className="field">
              <span className="field-label">Status</span>
              <select className="select" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Prioritas (memengaruhi skor beban)</span>
              <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as ProjectPriority)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Target Tanggal / BAST (opsional)</span>
              <input className="input" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Tambah Rekan PIC / Sub-PIC (opsional)</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <select className="select" value={extraMemberId} onChange={(e) => setExtraMemberId(e.target.value)}>
                  <option value="">Hanya saya (PIC)</option>
                  {users.filter((u) => u.isActive && u.id !== user.id).map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
                <select
                  className="select"
                  style={{ width: 108 }}
                  value={extraMemberRole}
                  disabled={!extraMemberId}
                  onChange={(e) => setExtraMemberRole(e.target.value as 'pic' | 'sub_pic')}
                >
                  <option value="sub_pic">Sub-PIC</option>
                  <option value="pic">PIC</option>
                </select>
              </div>
            </label>
          </div>

          {products.length > 0 ? (
            <div className="field">
              <span className="field-label">Produk yang Terlibat (multi-pilih)</span>
              <div className="checkbox-grid">
                {products.filter((p) => p.isActive).map((prod) => (
                  <label key={prod.id} className="checkbox-card">
                    <input
                      type="checkbox"
                      checked={selectedProducts.includes(prod.id)}
                      onChange={() => toggleProduct(prod.id)}
                    />
                    <span>
                      <strong>{prod.name}</strong>
                      {prod.vendor ? <span className="muted"> · {prod.vendor}</span> : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <div className="form-grid">
            <label className="field">
              <span className="field-label">Product Manager (PM) — opsional</span>
              <select className="select" value={pmContactId} onChange={(e) => setPmContactId(e.target.value)}>
                <option value="">Belum ditetapkan</option>
                {contacts.filter((c) => c.roleType === 'pm' && c.isActive !== false).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}{c.productName ? ` · ${c.productName}` : ''}{c.company ? ` (${c.company})` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {contacts.some((c) => c.roleType !== 'pm' && c.isActive !== false) ? (
            <div className="field">
              <span className="field-label">Principal Terkait (SE / Sales Principal, multi-pilih)</span>
              <div className="checkbox-grid">
                {contacts.filter((c) => c.roleType !== 'pm' && c.isActive !== false).map((c) => (
                  <label key={c.id} className="checkbox-card">
                    <input
                      type="checkbox"
                      checked={selectedPrincipals.includes(c.id)}
                      onChange={() =>
                        setSelectedPrincipals((prev) =>
                          prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                        )
                      }
                    />
                    <span>
                      <strong>{c.name}</strong>{' '}
                      <span className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                        {CONTACT_ROLE_LABELS[c.roleType]}
                      </span>
                      {c.company || c.productName ? (
                        <span className="muted"> · {[c.company, c.productName].filter(Boolean).join(' / ')}</span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <label className="field">
            <span className="field-label">Next Action</span>
            <input
              className="input"
              value={nextAction}
              onChange={(e) => setNextAction(e.target.value)}
              placeholder="Contoh: Kirim revisi BoQ & jadwal demo ke partner"
            />
          </label>

          <label className="field">
            <span className="field-label">Deskripsi / Catatan Awal</span>
            <textarea
              className="textarea"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ringkasan scope pekerjaan, topologi singkat, atau catatan penting..."
            />
          </label>
        </div>

        <div className="dialog-footer">
          <button
            type="button"
            className="btn"
            onClick={() => {
              reset();
              onClose();
            }}
          >
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Menyimpan...' : 'Simpan Project'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
