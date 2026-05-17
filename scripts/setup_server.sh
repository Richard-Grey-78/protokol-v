#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DOMAIN="${DOMAIN:-}"
EMAIL="${EMAIL:-}"
NAIVE_USERNAME="${NAIVE_USERNAME:-}"
NAIVE_PASSWORD="${NAIVE_PASSWORD:-}"
WWW_ROOT="${WWW_ROOT:-/var/www/html}"
INSTALL_GO="${INSTALL_GO:-true}"

if [[ -z "${DOMAIN}" || -z "${EMAIL}" || -z "${NAIVE_USERNAME}" || -z "${NAIVE_PASSWORD}" ]]; then
  echo "Usage:"
  echo "  DOMAIN=proxy.example.com EMAIL=admin@example.com NAIVE_USERNAME=user NAIVE_PASSWORD=pass bash scripts/setup_server.sh"
  exit 1
fi

cd "${PROJECT_DIR}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo DOMAIN=... EMAIL=... NAIVE_USERNAME=... NAIVE_PASSWORD=... bash scripts/setup_server.sh"
  exit 1
fi

echo "[1/7] Installing base packages..."
apt update
apt install -y curl git ufw ca-certificates debian-keyring debian-archive-keyring apt-transport-https build-essential

if [[ "${INSTALL_GO}" == "true" ]]; then
  apt install -y golang-go
fi

echo "[2/7] Building Caddy with Naive forward proxy plugin..."
export PATH="${PATH}:/root/go/bin:/usr/local/go/bin"
if ! command -v xcaddy >/dev/null 2>&1; then
  go install github.com/caddyserver/xcaddy/cmd/xcaddy@latest
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf "${tmpdir}"' EXIT
pushd "${tmpdir}" >/dev/null
/root/go/bin/xcaddy build --with github.com/caddyserver/forwardproxy=github.com/klzgrad/forwardproxy@naive
install -m 0755 ./caddy /usr/local/bin/caddy
popd >/dev/null

echo "[3/7] Installing Caddy systemd service..."
cat >/etc/systemd/system/caddy.service <<EOF
[Unit]
Description=Caddy
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
ExecStart=/usr/local/bin/caddy run --environ --config /etc/caddy/Caddyfile
ExecReload=/usr/local/bin/caddy reload --config /etc/caddy/Caddyfile
TimeoutStopSec=5s
LimitNOFILE=1048576
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF

echo "[4/7] Writing Caddy config..."
mkdir -p /etc/caddy "${WWW_ROOT}"

cat >/etc/caddy/Caddyfile <<EOF
{
  order forward_proxy before file_server
}

${DOMAIN}:443 {
  tls ${EMAIL}

  forward_proxy {
    basic_auth ${NAIVE_USERNAME} ${NAIVE_PASSWORD}
    hide_ip
    hide_via
    probe_resistance
  }

  file_server {
    root ${WWW_ROOT}
  }
}
EOF

if [[ ! -f "${WWW_ROOT}/index.html" ]]; then
  cat >"${WWW_ROOT}/index.html" <<EOF
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${DOMAIN}</title>
  </head>
  <body>
    <h1>${DOMAIN}</h1>
    <p>Service is available.</p>
  </body>
</html>
EOF
fi

echo "[5/7] Enabling service..."
systemctl daemon-reload
systemctl enable --now caddy

echo "[6/7] Configuring firewall..."
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "[7/7] Validating local config..."
/usr/local/bin/caddy validate --config /etc/caddy/Caddyfile
systemctl status caddy --no-pager || true

echo "Naive server setup complete."
echo "Domain: ${DOMAIN}"
echo "Client endpoint: ${DOMAIN}:443"
