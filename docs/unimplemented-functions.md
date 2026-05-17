# Не реализованные функции и зависимости

Дата: 15 марта 2026

## Назначение

Файл фиксирует именно то, что **еще не закрыто** в текущем `v0` после последних доработок.

## Уже закрыто в коде (baseline)

- `SecureDnsManager`:
  - `assertNoFallback()`;
  - `bootstrapTrustedResolverMaterial()`;
  - `installPerPlatformDnsGuards()`;
  - `verifyIpv6ResolverParity()`.
- `BootstrapManager`/bundle:
  - remote bootstrap loading;
  - SHA-256 validation (`validateBootstrapAuthenticity`);
  - local fallback.
- Transport:
  - `TcpProbeTransportAdapter`;
  - `HttpProbeTransportAdapter`;
  - config-driven выбор адаптера.
- Lab/Diagnostics:
  - lab report export;
  - telemetry/session artifacts;
  - harness analysis;
  - опциональный `pcap` capture через `tshark`/`dumpcap`/`tcpdump`.

## Что остается незакрытым

- production-grade platform hardening для DNS/route enforcement (сейчас baseline checks);
- production-grade stealth/anti-detection поведение;
- дополнительные transport backend'ы сверх `tcp-probe` и `http-probe`;
- глубокая pcap/fault-injection интеграция (управляемые сценарии, авто-разбор capture, richer assertions).

## Ограниченные/служебные реализации

- `NullTransportAdapter` остается служебной no-op реализацией для wiring/test-сценариев.
- функции из [src/deferred/restrictedPlaceholders.ts](../src/deferred/restrictedPlaceholders.ts) используются как безопасные эвристики/точки расширения и не должны обходить fail-closed политику.

## Следующий безопасный этап

- усиление platform hardening (policy enforcement на уровне ОС);
- расширение transport matrix и health/recovery стратегий;
- углубление lab capture/analysis pipeline и regression-checks на его основе.
