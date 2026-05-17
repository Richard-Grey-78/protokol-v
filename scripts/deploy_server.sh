#!/usr/bin/env bash
set -euo pipefail

# Automated server-side setup for protokol_V probes:
# - nginx health endpoint
# - optional bootstrap-bundle hosting
# - tcp probe endpoint via socat + systemd
# - ufw rules

TCP_PORT="${TCP_PORT:-7443}"
HEALTH_PATH="${HEALTH_PATH:-/health}"
SERVER_NAME="${SERVER_NAME:-_}"
BOOTSTRAP_DIR="${BOOTSTRAP_DIR:-/var/www/protokol}"
ENABLE_BOOTSTRAP_HOSTING="${ENABLE_BOOTSTRAP_HOSTING:-true}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash scripts/deploy_server.sh"
  exit 1
fi

echo "[1/7] Installing packages..."
apt update
apt install -y nginx socat ufw curl ca-certificates

echo "[2/7] Writing nginx site..."
mkdir -p "${BOOTSTRAP_DIR}"

cat >/etc/nginx/sites-available/protokol-health <<EOF
server {
    listen 80;
    server_name ${SERVER_NAME};

    location = ${HEALTH_PATH} {
        add_header Content-Type text/plain;
        return 204;
    }

    location = /bootstrap-bundle.json {
        root ${BOOTSTRAP_DIR};
        default_type application/json;
        try_files /bootstrap-bundle.json =404;
    }
}
EOF

ln -sf /etc/nginx/sites-available/protokol-health /etc/nginx/sites-enabled/protokol-health
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl restart nginx
systemctl enable nginx

echo "[3/7] Configuring TCP probe service on port ${TCP_PORT}..."
cat >/etc/systemd/system/protokol-tcp-probe.service <<EOF
[Unit]
Description=Protokol TCP Probe Endpoint
After=network.target

[Service]
Type=simple
ExecStart=/usr/bin/socat -d -d TCP-LISTEN:${TCP_PORT},reuseaddr,fork -
Restart=always
RestartSec=1

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now protokol-tcp-probe.service

echo "[4/7] Configuring firewall..."
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow "${TCP_PORT}"/tcp
ufw --force enable

echo "[5/7] Bootstrap hosting hint..."
if [[ "${ENABLE_BOOTSTRAP_HOSTING}" == "true" ]]; then
  if [[ -f "./bootstrap-bundle.json" ]]; then
    cp ./bootstrap-bundle.json "${BOOTSTRAP_DIR}/bootstrap-bundle.json"
    echo "Copied ./bootstrap-bundle.json -> ${BOOTSTRAP_DIR}/bootstrap-bundle.json"
  else
    echo "Place your bootstrap file at: ${BOOTSTRAP_DIR}/bootstrap-bundle.json"
  fi
else
  echo "Bootstrap hosting disabled by ENABLE_BOOTSTRAP_HOSTING=false"
fi

echo "[6/7] Local checks..."
curl -sS -o /dev/null -w "HTTP %{http_code}\n" "http://127.0.0.1${HEALTH_PATH}"
if command -v nc >/dev/null 2>&1; then
  nc -vz 127.0.0.1 "${TCP_PORT}" || true
fi

echo "[7/7] Done."
echo "Health URL: http://<server-ip>${HEALTH_PATH}"
echo "TCP endpoint: <server-ip>:${TCP_PORT}"
echo "Bootstrap URL: http://<server-ip>/bootstrap-bundle.json"
