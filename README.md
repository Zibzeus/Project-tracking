# Virtus SE Hub · IT Project Tracker

Aplikasi internal tracking project tim **Presales**, **Post-Sales**, dan **Hybrid SE** dengan arsitektur **Cloudflare Edge (UI + Workers AI) + Server Lokal (Node.js 24 + SQLite + Dokumen tanpa batas ukuran via Cloudflare Tunnel)**.

## Fitur Utama
- **Command Center:** Daily AI Advisor (`My Brief` & `Distributor-Wide`), Monday Take Notes (checklist interaktif + jadwal otomatis WIB), alert stale `>7d`, blocked, dan overload SE.
- **Dashboard Presales & Post-Sales Terpisah:** Pipeline stage bar (`Show Chart` / `Show Table`), Table & Kanban view, **5-Min Pre-Sync Quick Update** (`No change` stamp), dan **1-klik Handover → Post-Sales** dengan histori & dokumen tetap terbawa.
- **Workload Monitor Berbobot:** Skor otomatis (`PIC = 1.0`, `Sub-PIC = 0.5` × prioritas `Critical 1.5×`, `High 1.25×`, `Medium 1.0×`, `Low 0.75×`), kapasitas maksimal editable per member, status `Ringan / Optimal / High / Overload`, filter per produk, dan drill-down rincian beban.
- **Product Hub:** Master produk editable manual, mapping SE spesialis dengan status load real-time, multi-produk per project, dan peringatan risiko (`Belum Ada SE`, `1 SE Saja`, `Semua SE Sibuk`).
- **Request & Priority Matrix (2×2):** Member dapat mengajukan kebutuhan ke Leader Team; otomatis dipetakan ke kuadran Eisenhower **Q1 Kerjakan Sekarang**, **Q2 Jadwalkan**, **Q3 Delegasikan**, dan **Q4 Tunda / Tidak Perlu** lengkap dengan delegasi & keputusan leader.
- **Dual-Role & RBAC:** Mendukung `role` utama + `secondary_role` (hak privilege ganda, misalnya `Administrator + Leader Team`), `Presales`, `Post-Sales`, dan `Hybrid SE`.
- **Grand Dashboard, PoV Tracker & Demo Units:** Analitik eksekutif (`Show Chart` / `Show Table`, Win Rate), PoV Tracker dengan *Success Criteria* & countdown expiry lisensi (`<=14 hari` di Alert Center & AI Advisor), serta inventaris Demo Units yang otomatis tersinkron (`Ready` ↔ `On PoV`) dengan history audit log.
- **BOM & VM Sizing (Multi-Produk + SKU):** Preset cepat SKU **ExtraHop** & **CrowdStrike**, baris SKU custom, kalkulator kebutuhan VM (`+10% overhead` vs Reference Host), quote berversi (`vN`, `Primary`), export CSV, dan tampil langsung di tab **BOM & Sizing** pada detail Project.
- **Content Showcase & Biweekly Sync Hub:** Repositori materi presentasi (upload file lokal chunked + external link dengan preview aman PDF/gambar & HTML sandboxed) dan arsip rapat rutin dengan tombol **1-klik Impor dari Monday Take Notes AI**.
- **Dokumen Lokal Tanpa Batas Ukuran:** Chunked streaming upload (16 MB/chunk) langsung ke disk lokal (aman melewati batas 100 MB Cloudflare) dengan pengecekan cadangan ruang disk aman.

## Menjalankan Secara Lokal

```bash
# 1. Install dependencies frontend
cd web && npm install

# 2. Copy & sesuaikan konfigurasi lokal
cd .. && cp .env.example .env

# 3. Build frontend
npm run build

# 4. Jalankan server lokal (menyajikan API + static frontend)
npm start
```

## Pengujian Otomatis

```bash
npm run smoke
```

## Struktur Proyek
- `server/` — Backend HTTP, `node:sqlite`, auth/RBAC/dual-role, dual-track projects, chunked upload, workload engine, product hub, team requests 2×2 matrix, AI advisor & WIB scheduler.
- `web/` — Frontend React 19 + TypeScript + Vite (tema Virtus Technology Indonesia, Light/Dark mode, Privacy Mask, Quick Jump `⌘K`).
- `deploy/` — Template systemd service & skrip setup Cloudflare.
- `scripts/smoke.mjs` — Suite pengujian E2E & persistensi restart.

> Catatan keamanan: file `.env`, `data/` (SQLite & dokumen lokal), serta token tunnel tidak pernah di-commit ke repositori.
