# Automation Scripts

## 0) Naive quick start

Client setup on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup_client.ps1 -NaiveDomain proxy.example.com -NaiveUsername user -NaivePassword pass -RunPreflight
```

Client preflight:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\preflight_naive_client.ps1
```

Update client credentials later:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\configure_naive_client.ps1 -Domain proxy.example.com -Username user -Password pass
```

Server setup on Ubuntu:

```bash
sudo DOMAIN=proxy.example.com EMAIL=admin@example.com NAIVE_USERNAME=user NAIVE_PASSWORD=pass bash scripts/setup_server.sh
```

## 1) Server setup (Ubuntu)

Script: `scripts/setup_server.sh`

Run:

```bash
cd /path/to/protokol_V
sudo DOMAIN=proxy.example.com EMAIL=admin@example.com NAIVE_USERNAME=user NAIVE_PASSWORD=pass bash scripts/setup_server.sh
```

Required environment variables:

- `DOMAIN`
- `EMAIL`
- `NAIVE_USERNAME`
- `NAIVE_PASSWORD`

Example:

```bash
sudo DOMAIN=proxy.example.com EMAIL=admin@example.com NAIVE_USERNAME=user NAIVE_PASSWORD=pass bash scripts/setup_server.sh
```

## 2) Client smoke run (Windows PowerShell)

Script: `scripts/run_smoke.ps1`

Run from project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\run_smoke.ps1 -Iterations 50 -DelaySeconds 5
```

Parameters:

- `-ProjectPath` path to project root
- `-Iterations` number of runs
- `-DelaySeconds` pause between runs
- `-SkipBuild` skip `check/build`

Logs output:

- `logs\smoke\<timestamp>\run-XXX.log`
- `logs\smoke\<timestamp>\summary.json`

## 3) Client smoke run (Linux)

Script: `scripts/run_smoke_linux.sh`

Run:

```bash
cd /path/to/protokol_V
chmod +x scripts/run_smoke_linux.sh
bash scripts/run_smoke_linux.sh 50 5 false
```

Arguments:

1. `iterations` (default `50`)
2. `delay_seconds` (default `5`)
3. `skip_build` (`true`/`false`, default `false`)

Logs output:

- `logs/smoke/<timestamp>/run-XXX.log`
- `logs/smoke/<timestamp>/summary.json`

## 4) Production-like run (single Windows host)

Script: `scripts/run_production.ps1`

Run:

```powershell
cd C:\path\to\protokol_V
powershell -ExecutionPolicy Bypass -File .\scripts\run_production.ps1 -Iterations 200 -DelaySeconds 5
```

Parameters:

- `-ProjectPath`
- `-Iterations` (default `200`)
- `-DelaySeconds` (default `5`)
- `-SkipBuild`

Outputs:

- `logs\production\<timestamp>\summary.json`
- `logs\production\<timestamp>\console.log`
- `logs\production\<timestamp>\telemetry-events.ndjson`

NPM shortcuts:

```powershell
npm run prod-check
npm run prod-check:quick
```

## 5) Provisioning CLI

Build and initialize a bundle:

```powershell
npm run provision -- init --bundle provisioning-secrets.json --endpoint edge.example.com --key-id ws-v1 --updated-by ops
```

Rotate the active key:

```powershell
npm run provision -- rotate --bundle provisioning-secrets.json --endpoint edge.example.com --new-key-id ws-v2 --updated-by ops
```

Optional envelope encryption:

```powershell
npm run provision -- encrypt --bundle provisioning-secrets.json --passphrase-file provisioning-master.key --updated-by ops
```

## 6) One-shot setup

Server:

```bash
sudo DOMAIN=proxy.example.com EMAIL=admin@example.com NAIVE_USERNAME=user NAIVE_PASSWORD=pass bash scripts/setup_server.sh
```

Client:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup_client.ps1 -NaiveDomain proxy.example.com -NaiveUsername user -NaivePassword pass -RunPreflight
```

## 7) Bootstrap package generator

Generate server/client-ready encrypted provisioning assets:

```powershell
npm run bootstrap:setup -- --endpoint edge.example.com --key-id ws-v1 --target both
```

Output directory by default:

- `runtime/bootstrap-packages/server`
- `runtime/bootstrap-packages/client`

## 8) Windows full-tunnel installer

Prepare local Windows experimental runtime, download `tun2socks` and `Wintun`, seed configs, and optionally run preflight:

```powershell
npm run install:windows-full-tunnel
```

Run preflight only:

```powershell
npm run preflight:windows
```
