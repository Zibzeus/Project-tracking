import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import {
  type AiProvider,
  type AppSettings,
  formatBytes,
  isLeaderOrAdmin,
  type User,
  type WaProvider,
  type WebhookType,
} from '../types';

interface SettingsViewProps {
  user: User;
  onProfileUpdated: (user: User) => void;
}

export function SettingsView({ user, onProfileUpdated }: SettingsViewProps) {
  const allowed = isLeaderOrAdmin(user);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [profileName, setProfileName] = useState(user.name);
  const [profileWa, setProfileWa] = useState(user.whatsappPhone || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [aiProvider, setAiProvider] = useState<AiProvider>('cloudflare');
  const [cfAccountId, setCfAccountId] = useState('');
  const [cfApiToken, setCfApiToken] = useState('');
  const [cfModel, setCfModel] = useState('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  const [customAiUrl, setCustomAiUrl] = useState('');
  const [customAiKey, setCustomAiKey] = useState('');
  const [customAiModel, setCustomAiModel] = useState('');
  const [timezone, setTimezone] = useState('Asia/Jakarta');
  const [dailyHour, setDailyHour] = useState('07:30');
  const [mondayHour, setMondayHour] = useState('07:30');
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookType, setWebhookType] = useState<WebhookType>('generic');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookChatId, setWebhookChatId] = useState('');

  // WhatsApp multi-gateway settings
  const [waEnabled, setWaEnabled] = useState(false);
  const [waProvider, setWaProvider] = useState<WaProvider>('waha');
  const [waApiUrl, setWaApiUrl] = useState('');
  const [waApiToken, setWaApiToken] = useState('');
  const [waSession, setWaSession] = useState('default');
  const [waPhoneNumberId, setWaPhoneNumberId] = useState('');
  const [waGroupId, setWaGroupId] = useState('');
  const [waLeaderPhone, setWaLeaderPhone] = useState('');
  const [waNotifyDaily, setWaNotifyDaily] = useState(true);
  const [waNotifyMonday, setWaNotifyMonday] = useState(true);
  const [waNotifyRequests, setWaNotifyRequests] = useState(true);
  const [waTestTarget, setWaTestTarget] = useState('');
  const [wahaStatus, setWahaStatus] = useState<{
    session: string;
    status: string;
    engine: string | null;
    me: { id: string; pushName: string } | null;
    qrDataUrl: string | null;
  } | null>(null);
  const [wahaGroups, setWahaGroups] = useState<Array<{ id: string; name: string }>>([]);
  const [wahaBusy, setWahaBusy] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    api.getSettings(controller.signal)
      .then((res) => {
        setSettings(res);
        setAiProvider(res.aiProvider);
        setCfAccountId(res.cfAccountId || '');
        setCfModel(res.cfModel || '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
        setCustomAiUrl(res.customAiUrl || '');
        setCustomAiModel(res.customAiModel || '');
        setTimezone(res.scheduleTimezone || 'Asia/Jakarta');
        setDailyHour(res.dailyHour || '07:30');
        setMondayHour(res.mondayHour || '07:30');
        setWebhookEnabled(Boolean(res.webhookEnabled));
        setWebhookType(res.webhookType || 'generic');
        setWebhookChatId(res.webhookChatId || '');
        setWaEnabled(Boolean(res.waEnabled));
        setWaProvider(res.waProvider || 'waha');
        setWaApiUrl(res.waApiUrl || '');
        setWaSession(res.waSession || 'default');
        setWaPhoneNumberId(res.waPhoneNumberId || '');
        setWaGroupId(res.waGroupId || '');
        setWaLeaderPhone(res.waLeaderPhone || '');
        setWaNotifyDaily(res.waNotifyDaily !== false);
        setWaNotifyMonday(res.waNotifyMonday !== false);
        setWaNotifyRequests(res.waNotifyRequests !== false);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Gagal memuat pengaturan.');
      });
    return () => controller.abort();
  }, [allowed]);

  if (!allowed) {
    return (
      <section aria-label="Pengaturan">
        <div className="empty-state">Menu Sistem &amp; Pengaturan hanya dapat diakses oleh Leader Team dan Administrator.</div>
      </section>
    );
  }

  async function handleProfileSave(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateProfile({
        name: profileName,
        whatsappPhone: profileWa,
        currentPassword: newPassword ? currentPassword : undefined,
        newPassword: newPassword || undefined,
      });
      onProfileUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Profil & nomor WhatsApp Anda diperbarui.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui profil.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSettingsSave(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateSettings({
        aiProvider,
        cfAccountId,
        cfApiToken: cfApiToken.trim() || undefined,
        cfModel,
        customAiUrl,
        customAiKey: customAiKey.trim() || undefined,
        customAiModel,
        scheduleTimezone: timezone,
        dailyHour,
        mondayHour,
        webhookEnabled,
        webhookType,
        webhookUrl: webhookUrl.trim() || undefined,
        webhookChatId,
        waEnabled,
        waProvider,
        waApiUrl,
        waApiToken: waApiToken.trim() || undefined,
        waSession,
        waPhoneNumberId,
        waGroupId,
        waLeaderPhone,
        waNotifyDaily,
        waNotifyMonday,
        waNotifyRequests,
      });
      setSettings(updated);
      setCfApiToken('');
      setCustomAiKey('');
      setWebhookUrl('');
      setWaApiToken('');
      setNotice('Pengaturan AI, WhatsApp, jadwal, dan webhook tersimpan (token terenkripsi Post-Quantum).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestAi() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.testAi();
      setNotice(`Tes AI (${res.providerUsed}): ${res.sample}${res.warning ? ` — ${res.warning}` : ''}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tes AI gagal.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestWebhook() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.testWebhook();
      setNotice('Pesan tes Webhook berhasil terkirim.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tes Webhook gagal.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestWhatsApp() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.testWhatsApp(waTestTarget.trim() || undefined);
      setNotice(`Tes WhatsApp berhasil terkirim via ${res.provider} ke ${res.targetMasked}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tes WhatsApp gagal.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckWaha() {
    setWahaBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.getWahaStatus(true);
      setWahaStatus(res);
      if (res.status === 'WORKING') {
        setNotice(`WAHA terhubung (${res.me?.pushName || res.me?.id || res.session}).`);
      } else if (res.status === 'SCAN_QR_CODE') {
        setNotice('Session WAHA siap. Silakan scan QR code di bawah menggunakan WhatsApp HP.');
      } else if (res.status === 'FAILED') {
        setError('Session WAHA gagal dimulai (biasanya karena QR kedaluwarsa). Coba klik Cek Status & QR WAHA sekali lagi atau periksa log container vti-waha.');
      } else {
        setNotice(`Status session WAHA: ${res.status}. Tunggu beberapa detik lalu cek ulang.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memeriksa status WAHA.');
    } finally {
      setWahaBusy(false);
    }
  }

  async function handleFetchWahaGroups() {
    setWahaBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.listWahaGroups();
      setWahaGroups(res.groups);
      if (res.groups.length === 0) {
        setNotice('Belum ada grup WhatsApp ditemukan pada akun yang tertaut.');
      } else {
        setNotice(`${res.groups.length} grup WhatsApp ditemukan. Pilih grup tim lalu klik Simpan Pengaturan.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengambil daftar grup WA.');
    } finally {
      setWahaBusy(false);
    }
  }

  const diskPct = settings && settings.storage.totalBytes > 0
    ? Math.round((settings.storage.usedBytes / settings.storage.totalBytes) * 100)
    : 0;

  return (
    <section aria-label="Pengaturan">
      <div className="page-header">
        <div>
          <h1 className="page-title">Pengaturan Sistem</h1>
          <p className="page-subtitle">Khusus Leader Team &amp; Administrator: Enkripsi Post-Quantum PII, WhatsApp Multi-Gateway, AI Advisor, dan jadwal otomatis.</p>
        </div>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="form-stack">
        {settings?.pqc ? (
          <div className="card" style={{ borderLeft: '3px solid var(--emerald)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <h2 className="card-title" style={{ margin: 0 }}>Enkripsi Post-Quantum (PQC) Aktif</h2>
              <span className="badge badge-ok">{settings.pqc.nistStandard}</span>
            </div>
            <p className="muted" style={{ margin: '6px 0 8px', fontSize: 12.5 }}>
              Algoritma: <strong>{settings.pqc.algorithm}</strong> · Key Fingerprint: <span className="mono">{settings.pqc.keyId}</span>
            </p>
            <div className="chip-list">
              <span className="badge badge-blue">{settings.pqc.encryptedUsers} akun terenkripsi (Email &amp; WA)</span>
              <span className="badge badge-blue">{settings.pqc.encryptedProjects} project terenkripsi (Customer/Partner)</span>
              <span className="badge badge-blue">{settings.pqc.encryptedPovs} PoV terenkripsi</span>
              <span className="badge badge-blue">{settings.pqc.encryptedVaultEntries ?? 0} item Vault PoV terenkripsi</span>
              <span className="badge badge-neutral">Secret API tokens terenkripsi</span>
            </div>
          </div>
        ) : null}

        {settings ? (
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 8 }}>Penyimpanan Lokal Server</h2>
            <div className="progress-track" style={{ marginBottom: 8 }}>
              <div className="progress-fill" style={{ width: `${diskPct}%`, background: diskPct > 90 ? 'var(--danger)' : undefined }} />
            </div>
            <div className="muted" style={{ fontSize: 13 }}>
              Terpakai {formatBytes(settings.storage.usedBytes)} / {formatBytes(settings.storage.totalBytes)} ({diskPct}%) ·
              Sisa ruang kosong: <strong>{formatBytes(settings.storage.freeBytes)}</strong>
              {settings.storage.uploadsBytes !== undefined
                ? ` · Total dokumen project: ${formatBytes(settings.storage.uploadsBytes)}`
                : ''}
            </div>
          </div>
        ) : null}

        <form className="card form-stack" onSubmit={handleProfileSave}>
          <h2 className="card-title">Profil &amp; WhatsApp Saya</h2>
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Nama</span>
              <input className="input" value={profileName} onChange={(e) => setProfileName(e.target.value)} required minLength={2} />
            </label>
            <label className="field">
              <span className="field-label">Email</span>
              <input className="input" value={user.email} disabled />
            </label>
            <label className="field">
              <span className="field-label">Nomor WhatsApp</span>
              <input className="input mono" value={profileWa} onChange={(e) => setProfileWa(e.target.value)} placeholder="081234567890" />
            </label>
            <label className="field">
              <span className="field-label">Password Saat Ini (jika ganti password)</span>
              <input className="input" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
            </label>
            <label className="field">
              <span className="field-label">Password Baru</span>
              <input className="input" type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Kosongkan bila tidak ganti" autoComplete="new-password" />
            </label>
          </div>
          <div>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan Profil</button>
          </div>
        </form>

        {settings ? (
          <form className="card form-stack" onSubmit={handleSettingsSave}>
            <h2 className="card-title">Integrasi WhatsApp (Multi-Gateway)</h2>
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
              Kirim otomatis Daily Advisor, Monday Take Notes, pengingat Request Matrix urgent (H-1 / Hari-H / Q1 baru), dan hasil Request selesai langsung ke WhatsApp.
            </p>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
              <input type="checkbox" checked={waEnabled} onChange={(e) => setWaEnabled(e.target.checked)} />
              Aktifkan Notifikasi WhatsApp Otomatis
            </label>

            <div className="form-grid">
              <label className="field">
                <span className="field-label">Provider Gateway WhatsApp</span>
                <select className="select" value={waProvider} onChange={(e) => setWaProvider(e.target.value as WaProvider)}>
                  <option value="waha">WAHA / Evolution API (Self-Hosted)</option>
                  <option value="fonnte">Fonnte API</option>
                  <option value="meta_cloud">Meta WhatsApp Business Cloud API</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">
                  API URL Gateway {waProvider === 'waha' ? '(Wajib untuk WAHA)' : '(Opsional default)'}
                </span>
                <input
                  className="input"
                  value={waApiUrl}
                  onChange={(e) => setWaApiUrl(e.target.value)}
                  placeholder={waProvider === 'waha' ? 'http://127.0.0.1:3300' : waProvider === 'fonnte' ? 'https://api.fonnte.com/send' : 'https://graph.facebook.com/v21.0'}
                />
              </label>
              <label className="field">
                <span className="field-label">
                  API Token / Key {settings.hasWaApiToken ? `(${settings.waApiTokenMasked})` : ''}
                </span>
                <input
                  className="input"
                  type="password"
                  value={waApiToken}
                  onChange={(e) => setWaApiToken(e.target.value)}
                  placeholder={settings.hasWaApiToken ? 'Kosongkan untuk mempertahankan token' : 'Masukkan API Token'}
                  autoComplete="off"
                />
              </label>
              {waProvider === 'waha' ? (
                <label className="field">
                  <span className="field-label">Nama Session WAHA</span>
                  <input className="input mono" value={waSession} onChange={(e) => setWaSession(e.target.value)} placeholder="default" />
                </label>
              ) : null}
              {waProvider === 'meta_cloud' ? (
                <label className="field">
                  <span className="field-label">Phone Number ID (Meta)</span>
                  <input className="input mono" value={waPhoneNumberId} onChange={(e) => setWaPhoneNumberId(e.target.value)} placeholder="Contoh: 123456789012345" />
                </label>
              ) : null}
              <label className="field">
                <span className="field-label">ID Grup WA Tim (Daily Leader &amp; Monday)</span>
                <input className="input mono" value={waGroupId} onChange={(e) => setWaGroupId(e.target.value)} placeholder="Contoh: 120363xxxx@g.us" />
              </label>
              <label className="field">
                <span className="field-label">Nomor WA Leader Fallback (opsional)</span>
                <input className="input mono" value={waLeaderPhone} onChange={(e) => setWaLeaderPhone(e.target.value)} placeholder="6281234567890" />
              </label>
            </div>

            <div className="checkbox-grid">
              <label className="checkbox-card">
                <input type="checkbox" checked={waNotifyDaily} onChange={(e) => setWaNotifyDaily(e.target.checked)} />
                Daily Advisor (Personal ke WA member + Leader ke Grup/Leader)
              </label>
              <label className="checkbox-card">
                <input type="checkbox" checked={waNotifyMonday} onChange={(e) => setWaNotifyMonday(e.target.checked)} />
                Monday Take Notes (Senin pagi ke Grup &amp; Leader)
              </label>
              <label className="checkbox-card">
                <input type="checkbox" checked={waNotifyRequests} onChange={(e) => setWaNotifyRequests(e.target.checked)} />
                Alert Request Matrix Q1 / H-1 ke Leader &amp; Hasil Selesai ke Pengaju
              </label>
            </div>

            {waProvider === 'waha' ? (
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: 12,
                  background: 'var(--bg-muted, rgba(255,255,255,0.03))',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13 }}>Koneksi WAHA (QR &amp; Daftar Grup)</strong>
                    {wahaStatus ? (
                      <span
                        className={`badge ${
                          wahaStatus.status === 'WORKING'
                            ? 'badge-ok'
                            : wahaStatus.status === 'SCAN_QR_CODE'
                              ? 'badge-warn'
                              : wahaStatus.status === 'FAILED'
                                ? 'badge-danger'
                                : 'badge-blue'
                        }`}
                      >
                        {wahaStatus.status}
                        {wahaStatus.engine ? ` · ${wahaStatus.engine}` : ''}
                      </span>
                    ) : null}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button type="button" className="btn btn-sm" disabled={wahaBusy || busy} onClick={() => void handleCheckWaha()}>
                      {wahaBusy ? 'Memuat...' : 'Cek Status & QR WAHA'}
                    </button>
                    <button type="button" className="btn btn-sm" disabled={wahaBusy || busy} onClick={() => void handleFetchWahaGroups()}>
                      Ambil Daftar Grup WA
                    </button>
                  </div>
                </div>

                {wahaStatus?.status === 'WORKING' && wahaStatus.me ? (
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    Tertaut sebagai: <strong>{wahaStatus.me.pushName || 'Akun WhatsApp'}</strong>{' '}
                    {wahaStatus.me.id ? <span className="mono">({wahaStatus.me.id})</span> : null}
                  </div>
                ) : null}

                {wahaStatus?.qrDataUrl ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
                    <img
                      src={wahaStatus.qrDataUrl}
                      alt="QR Code Login WhatsApp WAHA"
                      width={220}
                      height={220}
                      style={{
                        width: 220,
                        height: 220,
                        background: '#ffffff',
                        padding: 8,
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                        display: 'block',
                      }}
                    />
                    <div className="muted" style={{ fontSize: 12.5, maxWidth: 320, lineHeight: 1.5 }}>
                      <strong>Scan QR ini dari WhatsApp HP:</strong><br />
                      Buka WhatsApp → <em>Perangkat Tertaut</em> → <em>Tautkan Perangkat</em> → arahkan kamera ke QR di samping, lalu klik <strong>Cek Status &amp; QR WAHA</strong> lagi hingga status menjadi <strong>WORKING</strong>.
                    </div>
                  </div>
                ) : null}

                {wahaGroups.length > 0 ? (
                  <label className="field" style={{ maxWidth: 420, margin: 0 }}>
                    <span className="field-label">Pilih Grup WA Tim (otomatis isi kolom ID Grup WA Tim)</span>
                    <select
                      className="select"
                      value={wahaGroups.some((g) => g.id === waGroupId) ? waGroupId : ''}
                      onChange={(e) => {
                        if (e.target.value) setWaGroupId(e.target.value);
                      }}
                    >
                      <option value="">-- Pilih Grup WhatsApp ({wahaGroups.length}) --</option>
                      {wahaGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.id})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : null}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <input
                className="input mono"
                style={{ maxWidth: 240 }}
                value={waTestTarget}
                onChange={(e) => setWaTestTarget(e.target.value)}
                placeholder="Nomor / Grup tes (opsional)"
              />
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleTestWhatsApp()}>
                Tes Kirim WhatsApp
              </button>
            </div>

            <hr style={{ border: 'none', borderTop: '1px solid var(--border)', width: '100%', margin: '4px 0' }} />

            <h2 className="card-title">AI Advisor &amp; Jadwal Senin</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Default menggunakan <strong>Cloudflare Workers AI</strong> (kuota gratis harian). File dokumen &amp; isi PoV Vault tidak pernah keluar ke AI. Refresh manual dikunci untuk semua member agar hemat token — otomatis jalan tiap hari kerja pukul <strong>{dailyHour || '07:30'} WIB</strong>.
            </p>

            <div className="form-grid">
              <label className="field">
                <span className="field-label">Provider AI</span>
                <select className="select" value={aiProvider} onChange={(e) => setAiProvider(e.target.value as AiProvider)}>
                  <option value="cloudflare">Cloudflare Workers AI (Free Tier)</option>
                  <option value="ollama">Ollama Lokal (100% Offline)</option>
                  <option value="openai_compat">OpenAI-Compatible API</option>
                  <option value="local_summary">Analitik Lokal (Tanpa LLM)</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Zona Waktu Jadwal</span>
                <input className="input" value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Asia/Jakarta" />
              </label>
            </div>

            {aiProvider === 'cloudflare' ? (
              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Cloudflare Account ID</span>
                  <input className="input" value={cfAccountId} onChange={(e) => setCfAccountId(e.target.value)} />
                </label>
                <label className="field">
                  <span className="field-label">
                    Cloudflare API Token {settings.hasCfApiToken ? `(${settings.cfApiTokenMasked})` : ''}
                  </span>
                  <input className="input" type="password" value={cfApiToken} onChange={(e) => setCfApiToken(e.target.value)} placeholder={settings.hasCfApiToken ? 'Kosongkan untuk mempertahankan token' : 'Masukkan API Token'} autoComplete="off" />
                </label>
                <label className="field">
                  <span className="field-label">Model Workers AI</span>
                  <input className="input mono" value={cfModel} onChange={(e) => setCfModel(e.target.value)} />
                </label>
              </div>
            ) : null}

            {aiProvider === 'ollama' || aiProvider === 'openai_compat' ? (
              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Base URL API</span>
                  <input className="input" value={customAiUrl} onChange={(e) => setCustomAiUrl(e.target.value)} />
                </label>
                <label className="field">
                  <span className="field-label">Model</span>
                  <input className="input mono" value={customAiModel} onChange={(e) => setCustomAiModel(e.target.value)} />
                </label>
                {aiProvider === 'openai_compat' ? (
                  <label className="field">
                    <span className="field-label">
                      API Key {settings.hasCustomAiKey ? `(${settings.customAiKeyMasked})` : ''}
                    </span>
                    <input className="input" type="password" value={customAiKey} onChange={(e) => setCustomAiKey(e.target.value)} autoComplete="off" />
                  </label>
                ) : null}
              </div>
            ) : null}

            <div className="form-grid">
              <label className="field">
                <span className="field-label">Jam Daily Advisor (Senin–Jumat)</span>
                <input className="input" type="time" value={dailyHour} onChange={(e) => setDailyHour(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Jam Monday Take Notes (Senin)</span>
                <input className="input" type="time" value={mondayHour} onChange={(e) => setMondayHour(e.target.value)} />
              </label>
            </div>

            <hr style={{ border: 'none', borderTop: '1px solid var(--border)', width: '100%', margin: '4px 0' }} />

            <h3 style={{ margin: 0, fontSize: 15 }}>Notifikasi Webhook Tambahan (Opsional)</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={webhookEnabled} onChange={(e) => setWebhookEnabled(e.target.checked)} />
              Kirim otomatis Daily Manager &amp; Monday Take Notes ke Webhook
            </label>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Tipe Webhook</span>
                <select className="select" value={webhookType} onChange={(e) => setWebhookType(e.target.value as WebhookType)}>
                  <option value="generic">Generic JSON</option>
                  <option value="telegram">Telegram Bot API</option>
                  <option value="slack">Slack Incoming Webhook</option>
                  <option value="teams">Microsoft Teams Webhook</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">
                  URL Webhook {settings.hasWebhookUrl ? `(${settings.webhookUrlMasked})` : ''}
                </span>
                <input className="input" type="url" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder={settings.hasWebhookUrl ? 'Kosongkan untuk mempertahankan URL lama' : 'https://...'} />
              </label>
              {webhookType === 'telegram' ? (
                <label className="field">
                  <span className="field-label">Telegram Chat ID</span>
                  <input className="input" value={webhookChatId} onChange={(e) => setWebhookChatId(e.target.value)} placeholder="-100..." />
                </label>
              ) : null}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>Simpan Pengaturan</button>
              <button type="button" className="btn" disabled={busy} onClick={() => void handleTestAi()}>Tes Koneksi AI</button>
              <button type="button" className="btn" disabled={busy || !settings.hasWebhookUrl} onClick={() => void handleTestWebhook()}>
                Tes Webhook
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}
