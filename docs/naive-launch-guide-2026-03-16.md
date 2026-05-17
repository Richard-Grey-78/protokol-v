# Protokol V Naive Launch Guide

Date: 2026-03-16

## What Is Already Done

The project has already been adapted from the old `ws-stealth` bootstrap flow to a `sing-box` based client runtime with a `naive` outbound.

Completed changes:

- Added `sing-box` transport support to the project runtime.
- Added a process-managed `sing-box` adapter in the transport layer.
- Downloaded and placed `sing-box.exe` in `runtime/bin/sing-box.exe`.
- Downloaded and placed `libcronet.dll` in `runtime/bin/libcronet.dll`.
- Switched `bootstrap-bundle.json` to `transport.type = "sing-box"`.
- Configured the client bootstrap to use a `naive` outbound and keep local SOCKS on `127.0.0.1:1080`.
- Kept compatibility with the current Windows full-tunnel path via `tun2socks`.
- Added server setup for `NaiveProxy` style deployment using `Caddy` with the forward proxy plugin.
- Added client setup, client configure, and client preflight scripts.
- Added docs and example server config files.

Key files:

- [`bootstrap-bundle.json`](/C:/Users/Richard/Desktop/проекты/protokol_V/bootstrap-bundle.json)
- [`runtime/bin/sing-box.exe`](/C:/Users/Richard/Desktop/проекты/protokol_V/runtime/bin/sing-box.exe)
- [`runtime/bin/libcronet.dll`](/C:/Users/Richard/Desktop/проекты/protokol_V/runtime/bin/libcronet.dll)
- [`scripts/setup_client.ps1`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/setup_client.ps1)
- [`scripts/configure_naive_client.ps1`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/configure_naive_client.ps1)
- [`scripts/preflight_naive_client.ps1`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/preflight_naive_client.ps1)
- [`scripts/setup_server.sh`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/setup_server.sh)
- [`scripts/Caddyfile.naive.example`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/Caddyfile.naive.example)
- [`docs/naive-setup.md`](/C:/Users/Richard/Desktop/проекты/protokol_V/docs/naive-setup.md)

## What Still Needs To Be Done

These are external deployment steps that still require your real infrastructure values:

1. Prepare a real public domain for the Naive server.
2. Point DNS for that domain to your Ubuntu server.
3. Choose a real username and password for the forward proxy.
4. Run the server setup on the Ubuntu host.
5. Configure the Windows client with the same domain, username, and password.
6. Run client preflight.
7. Start the client or Windows full-tunnel app.

## Current Client Runtime Shape

The active bootstrap is already set to:

- `transport.type = "sing-box"`
- local SOCKS endpoint: `127.0.0.1:1080`
- outbound type: `naive`

This means:

- the regular client flow can use the local SOCKS endpoint;
- the Windows full-tunnel flow can continue using `tun2socks`;
- the current [`full-tunnel.windows.json`](/C:/Users/Richard/Desktop/проекты/protokol_V/full-tunnel.windows.json) is already aligned with the expected SOCKS address.

## Server Setup

Run this on the Ubuntu server:

```bash
sudo DOMAIN=proxy.example.com EMAIL=admin@example.com NAIVE_USERNAME=user NAIVE_PASSWORD=pass bash scripts/setup_server.sh
```

What the server setup script does:

- installs required packages;
- installs Go if needed;
- builds `Caddy` with the Naive-compatible forward proxy plugin;
- writes `/etc/caddy/Caddyfile`;
- creates a simple static site under `/var/www/html`;
- enables and starts `caddy`;
- opens ports `80/tcp` and `443/tcp` in `ufw`;
- validates the `Caddy` configuration.

Inputs you must replace:

- `proxy.example.com`
- `admin@example.com`
- `user`
- `pass`

Important notes:

- the domain must already resolve to the Ubuntu server;
- port `80` and `443` must be reachable from the public internet;
- TLS issuance depends on the domain being reachable.

## Client Setup

Run this on the Windows client:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup_client.ps1 -NaiveDomain proxy.example.com -NaiveUsername user -NaivePassword pass -RunPreflight
```

What the client setup script does:

- runs `npm install`;
- builds the project;
- seeds missing config templates;
- ensures `sing-box.exe` and `libcronet.dll` exist in `runtime/bin`;
- updates `bootstrap-bundle.json` with your real Naive endpoint and credentials;
- optionally runs client preflight.

If you want Windows full-tunnel prepared too:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup_client.ps1 -NaiveDomain proxy.example.com -NaiveUsername user -NaivePassword pass -PrepareFullTunnel -RunPreflight
```

## Client Preflight

Manual preflight command:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\preflight_naive_client.ps1
```

What the preflight checks:

- project build status;
- presence of `bootstrap-bundle.json`;
- presence of `runtime/bin/sing-box.exe`;
- presence of `runtime/bin/libcronet.dll`;
- `transport.type == sing-box`;
- existence of a `naive` outbound in the bootstrap config;
- absence of placeholder values like `your-naive-domain.example.com` and `replace-me`;
- SOCKS endpoint consistency with `full-tunnel.windows.json`;
- `sing-box check` on the generated runtime config.

If preflight fails, do not start the client until it is green.

## How To Launch

### Option 1: Standard client mode

```powershell
npm run cli
```

This starts the normal interactive client flow.

### Option 2: Windows full-tunnel mode

First prepare the full-tunnel runtime:

```powershell
npm run install:windows-full-tunnel
```

Then launch:

```powershell
npm run app:windows
```

This path expects:

- Administrator PowerShell privileges;
- `tun2socks.exe` available in `runtime/bin`;
- `wintun.dll` available in `runtime/bin`;
- the local SOCKS endpoint on `127.0.0.1:1080`.

## Recommended First Run Order

1. Set up the Ubuntu server with the real domain and credentials.
2. Verify the domain resolves publicly.
3. Run client setup on Windows with the same domain and credentials.
4. Run client preflight.
5. Start `npm run cli` first.
6. Confirm the session reaches `ACTIVE` or at least expected runtime connectivity.
7. Only after that, move to `npm run app:windows` for full-tunnel mode.

## Useful Commands

Configure client credentials:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\configure_naive_client.ps1 -Domain proxy.example.com -Username user -Password pass
```

Client preflight:

```powershell
npm run preflight:naive
```

Windows full-tunnel preflight:

```powershell
npm run preflight:windows
```

Build only:

```powershell
npm run build
```

## Validation Status

The following has already been verified locally in this workspace:

- `npm run build` succeeds;
- the PowerShell setup/configure/preflight scripts parse correctly;
- `sing-box check` succeeds for the generated client runtime config;
- `bootstrap-bundle.json` is in `sing-box + naive` format;
- `sing-box.exe` and `libcronet.dll` are present in `runtime/bin`.

What was not verified locally:

- actual external server deployment on Ubuntu;
- live TLS issuance for your real domain;
- end-to-end connection using your final domain and credentials;
- bash syntax check of `scripts/setup_server.sh` on this Windows host, because local `bash/WSL` was not available.

## Expected Places To Edit Later

If you need to adjust the client bootstrap manually:

- [`bootstrap-bundle.json`](/C:/Users/Richard/Desktop/проекты/protokol_V/bootstrap-bundle.json)

If you need to adjust the server config template:

- [`scripts/Caddyfile.naive.example`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/Caddyfile.naive.example)

If you need to adjust client automation:

- [`scripts/setup_client.ps1`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/setup_client.ps1)
- [`scripts/configure_naive_client.ps1`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/configure_naive_client.ps1)
- [`scripts/preflight_naive_client.ps1`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/preflight_naive_client.ps1)

If you need to adjust server automation:

- [`scripts/setup_server.sh`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/setup_server.sh)

## Short Checklist

- Server domain is live and points to the Ubuntu host.
- Server setup command completed successfully.
- Client bootstrap contains real Naive credentials, not placeholders.
- Client preflight passes.
- `npm run cli` works before trying full-tunnel mode.
- Windows full-tunnel is only used after the base client path is confirmed.
