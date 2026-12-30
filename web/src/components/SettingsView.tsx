import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import {
  type AiProvider,
  type AppSettings,
  formatBytes,
  isAdmin,
  type User,
  type WebhookType,
} from '../types';

interface SettingsViewProps {
  user: User;
  onProfileUpdated: (user: User) => void;
}

export function SettingsView({ user, onProfileUpdated }: SettingsViewProps) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [profileName, setProfileName] = useState(user.name);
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

  useEffect(() => {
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
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Gagal memuat pengaturan.');
      });
    return () => controller.abort();
  }, []);

  async function handleProfileSave(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateProfile({
        name: profileName,
        currentPassword: newPassword ? currentPassword : undefined,
        newPassword: newPassword || undefined,
      });
      onProfileUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Profil Anda diperbarui.');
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
      });
      setSettings(updated);
      setCfApiToken('');
      setCustomAiKey('');
      setWebhookUrl('');
      setNotice('Pengaturan AI, jadwal, dan webhook tersimpan.');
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

  const diskPct = settings && settings.storage.totalBytes > 0
    ? Math.round((settings.storage.usedBytes / settings.storage.totalBytes) * 100)
    : 0;

  return (
    <section aria-label="Pengaturan">
      <div className="page-header">
        <div>
          <h1 className="page-title">Pengaturan</h1>
          <p className="page-subtitle">Profil akun, kapasitas penyimpanan lokal, Cloudflare Workers AI, dan jadwal reminder.</p>
        </div>
      </div>

      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
      {notice ? <div className="banner banner-ok">{notice}</div> : null}

      <div className="form-stack">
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
          <h2 className="card-title">Profil Saya</h2>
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
              <span className="field-label">Password Saat Ini (jika ganti password)</span>
              <input
                className="input"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
              />
            </label>
            <label className="field">
              <span className="field-label">Password Baru</span>
              <input
                className="input"
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Kosongkan bila tidak ganti"
                autoComplete="new-password"
              />
            </label>
          </div>
          <div>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan Profil</button>
          </div>
        </form>

        {isAdmin(user) && settings && !settings.limited ? (
          <form className="card form-stack" onSubmit={handleSettingsSave}>
            <h2 className="card-title">AI Advisor &amp; Jadwal Senin</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Default menggunakan <strong>Cloudflare Workers AI</strong> (kuota gratis harian). Hanya ringkasan teks project yang dikirim — file dokumen tidak pernah keluar dari server lokal.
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
                  <input className="input" value={cfAccountId} onChange={(e) => setCfAccountId(e.target.value)} placeholder="Contoh: 1a2b3c4d..." />
                </label>
                <label className="field">
                  <span className="field-label">
                    Cloudflare API Token {settings.hasCfApiToken ? `(${settings.cfApiTokenMasked})` : ''}
                  </span>
                  <input
                    className="input"
                    type="password"
                    value={cfApiToken}
                    onChange={(e) => setCfApiToken(e.target.value)}
                    placeholder={settings.hasCfApiToken ? 'Kosongkan untuk mempertahankan token lama' : 'Masukkan API Token Workers AI'}
                    autoComplete="off"
                  />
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
                  <input
                    className="input"
                    value={customAiUrl}
                    onChange={(e) => setCustomAiUrl(e.target.value)}
                    placeholder={aiProvider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1'}
                  />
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
                    <input
                      className="input"
                      type="password"
                      value={customAiKey}
                      onChange={(e) => setCustomAiKey(e.target.value)}
                      placeholder={settings.hasCustomAiKey ? 'Kosongkan untuk mempertahankan key lama' : 'Masukkan API Key'}
                      autoComplete="off"
                    />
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

            <h3 style={{ margin: 0, fontSize: 15 }}>Notifikasi Webhook (Opsional)</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={webhookEnabled}
                onChange={(e) => setWebhookEnabled(e.target.checked)}
              />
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
                <input
                  className="input"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder={settings.hasWebhookUrl ? 'Kosongkan untuk mempertahankan URL lama' : 'https://...'}
                />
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
