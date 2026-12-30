#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "=== Setup Cloudflare Pages + Tunnel untuk IT Project Tracker ==="
echo "Direktori: $APP_DIR"

if ! command -v wrangler >/dev/null 2>&1; then
  echo "Installing wrangler CLI..."
  npm install -g wrangler
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared belum terinstall."
  echo "Install Ubuntu/Debian:"
  echo "  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null"
  echo "  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | sudo tee /etc/apt/sources.list.d/cloudflared.list"
  echo "  sudo apt-get update && sudo apt-get install -y cloudflared"
  exit 1
fi

read -r -p "Domain API Tunnel (contoh: api-pm.domain.com): " API_DOMAIN
read -r -p "Domain Frontend Pages (contoh: pm.domain.com): " WEB_DOMAIN
read -r -p "Nama project Cloudflare Pages (default: it-project-tracker): " PAGES_NAME
PAGES_NAME="${PAGES_NAME:-it-project-tracker}"

echo ""
echo "1) Login Wrangler..."
wrangler login

echo "2) Build frontend dengan VITE_API_BASE_URL=https://$API_DOMAIN ..."
(cd "$APP_DIR/web" && VITE_API_BASE_URL="https://$API_DOMAIN" npm run build)

echo "3) Deploy ke Cloudflare Pages..."
wrangler pages deploy "$APP_DIR/web/dist" --project-name="$PAGES_NAME"

echo "4) Pastikan .env memiliki CORS_ORIGINS=https://$WEB_DOMAIN dan COOKIE_SECURE=1"
echo "5) Setup Cloudflare Tunnel:"
echo "   cloudflared tunnel login"
echo "   cloudflared tunnel create it-pm-tracker"
echo "   cloudflared tunnel route dns it-pm-tracker $API_DOMAIN"
echo "   cloudflared tunnel run --url http://127.0.0.1:3100 it-pm-tracker"
echo "6) Aktifkan systemd user service:"
echo "   mkdir -p ~/.config/systemd/user"
echo "   cp '$APP_DIR/deploy/pm-tracker.service' ~/.config/systemd/user/"
echo "   systemctl --user daemon-reload && systemctl --user enable --now pm-tracker"
