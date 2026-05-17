# Naive Setup

This project is now prepared to use `sing-box` with a `naive` outbound.

## Client

The active client bootstrap is in [`bootstrap-bundle.json`](/C:/Users/Richard/Desktop/проекты/protokol_V/bootstrap-bundle.json).

Replace these placeholders before connecting:

- `your-naive-domain.example.com`
- `replace-me` username
- `replace-me` password

The local SOCKS endpoint remains:

- `127.0.0.1:1080`

This matches the existing Windows full-tunnel path in [`full-tunnel.windows.json`](/C:/Users/Richard/Desktop/проекты/protokol_V/full-tunnel.windows.json).

## Server

Use a Caddy build that includes the Naive forward proxy plugin.

Reference:

- NaiveProxy server setup: [GitHub](https://github.com/klzgrad/naiveproxy)
- Caddy forward proxy plugin: [GitHub](https://github.com/caddyserver/forwardproxy)

Example build command:

```bash
go install github.com/caddyserver/xcaddy/cmd/xcaddy@latest
~/go/bin/xcaddy build --with github.com/caddyserver/forwardproxy=github.com/klzgrad/forwardproxy@naive
```

Example server config is provided in [`scripts/Caddyfile.naive.example`](/C:/Users/Richard/Desktop/проекты/protokol_V/scripts/Caddyfile.naive.example).

## Deployment Notes

- Use a real public domain with working HTTPS on port `443`.
- Put a normal static site behind `file_server` so the host looks legitimate.
- Keep `quic` disabled on the client first. Start with HTTP/2 transport before experimenting with HTTP/3.
- Keep `insecure_concurrency` at `0` unless you have a measured reason to raise it.
- Use current sing-box releases so the embedded Naive stack stays close to current Chromium behavior.
