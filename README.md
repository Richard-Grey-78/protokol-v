# Protokol V

`Protokol V` is a security-hardened networking skeleton focused on fail-closed session control, DNS hardening, transport diagnostics, and lab-grade stealth transport testing.

## What It Does

- Drives session lifecycle through a strict state machine.
- Verifies DNS and route safety before moving a session into `ACTIVE`.
- Applies OS-level lockdown on policy violations and unsafe rollback paths.
- Supports `tcp-probe`, `http-probe`, and `ws-stealth` transports.
- Supports process-managed `sing-box` transport profiles in addition to built-in probes.
- Uses a provisioned secret bundle with `keyId`-based rotation for `ws-stealth`.

## Production Inputs

The project now expects managed runtime inputs for production-like operation:

```text
platform-policy.json
provisioning-secrets.json
full-tunnel.windows.json
```

Templates are included:

```text
platform-policy.example.json
provisioning-secrets.example.json
full-tunnel.windows.example.json
```

- `platform-policy.json` controls Windows and Linux hardening behavior.
- `provisioning-secrets.json` stores active and retiring `ws-stealth` secrets for rotation.
- `provisioning-master.key` may be used to envelope-encrypt the provisioning bundle.
- `full-tunnel.windows.json` controls Windows full-tunnel runtime behavior.

## Commands

```bash
npm install
npm run build
npm run check
npm test
npm run test:e2e
npm run provision -- init --bundle provisioning-secrets.json --endpoint edge.example.com --key-id ws-v1 --updated-by ops
npm run bootstrap:setup -- --endpoint edge.example.com --key-id ws-v1 --target both
npm run install:windows-full-tunnel
npm run preflight:windows
```

CLI:

```bash
npm run cli
```

Windows full-tunnel app shell:

```bash
npm run app:windows
```

Server:

```bash
npm run server
```

One-shot setup:

```bash
bash scripts/setup_server.sh
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup_client.ps1
```

Bootstrap package generator:

```bash
npm run bootstrap:setup -- --endpoint edge.example.com --key-id ws-v1 --target both
```

## Status

`V1-Beta (Security-Hardened Skeleton)`

The project now includes:

- fail-closed rollback with OS-level lockdown hooks;
- managed Windows/Linux hardening policy loading;
- provisioned `ws-stealth` secret rotation via `keyId`;
- passing build, unit tests, and local E2E flow.

It is still a beta system, not a finished production VPN product.

## sing-box Integration

`Protokol V` can now treat `sing-box` as an external transport core. The bootstrap bundle may contain a
`sing-box` transport that carries a near-native `sing-box` JSON profile; the runtime will:

- locate the `sing-box` binary from `transport.binaryPath`, `runtime/bin`, or `SING_BOX_BIN`;
- materialize a generated runtime config under `runtime/sing-box/`;
- run `sing-box check -c ...` before startup;
- start `sing-box run -c ...`;
- expose a managed local SOCKS endpoint for the existing tunnel/full-tunnel flow.

See [`bootstrap-bundle.sing-box.example.json`](./bootstrap-bundle.sing-box.example.json) for an example bundle.
