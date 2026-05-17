# Контракты модулей и точки расширения

Дата: 15 марта 2026

## 1. Session Controller

Файл: [src/session/controller.ts](../src/session/controller.ts)

Роль:
- управляет lifecycle сессии;
- координирует bootstrap, DNS, tunnel, leak-checks и policy;
- поддерживает runtime reload для policy/sources.

Ключевой контракт:
- вход: `NetworkProfile`;
- выход: `SessionSnapshot`, telemetry events;
- критичный инвариант: fail-closed на небезопасных состояниях.

## 2. Secure DNS Manager

Файл: [src/dns/secureDnsManager.ts](../src/dns/secureDnsManager.ts)

Роль:
- читает системные resolvers/routes;
- формирует `SAFE / DEGRADED / UNSAFE`;
- проверяет fallback-path и IPv6 parity;
- применяет baseline DNS hardening hooks.

Реализованные методы:
- `initialize()`, `onNetworkChange()`, `assertNoFallback()`;
- `bootstrapTrustedResolverMaterial()`;
- `installPerPlatformDnsGuards()`;
- `verifyIpv6ResolverParity()`.

## 3. Leak Guard

Файл: [src/leakguard/leakGuard.ts](../src/leakguard/leakGuard.ts)

Роль:
- preflight/runtime оценка утечек;
- сигналы `LEAK_NONE / LEAK_SUSPECTED / POLICY_VIOLATION`.

Ключевые методы:
- `runPreflightChecks()`;
- `verifyRuntimePaths()`;
- `inspectSystemRoutes()`;
- `inspectSystemResolvers()`;
- `inspectIpv6LeakPaths()`.

## 4. Bootstrap Manager и Bundle

Файлы:
- [src/bootstrap/manager.ts](../src/bootstrap/manager.ts)
- [src/bootstrap/bundle.ts](../src/bootstrap/bundle.ts)

Роль:
- подготовка bootstrap context/materialized config;
- remote/local source selection;
- SHA-256 validation и fallback на local source.

Точки расширения:
- `concealBootstrapControlPlaneBehavior()`;
- `selectOperationalFallbackForSpecificProvider()`.

## 5. Tunnel/Transport

Файлы:
- [src/tunnel/manager.ts](../src/tunnel/manager.ts)
- [src/transport/adapter.ts](../src/transport/adapter.ts)

Реализовано:
- `TcpProbeTransportAdapter`;
- `HttpProbeTransportAdapter`;
- `ConfigDrivenTransportAdapter`;
- `NullTransportAdapter` как служебный no-op.

Ключевой контракт `TransportAdapter`:
- `init(configRef)`;
- `connect()`;
- `probe()`;
- `suspend()`;
- `resume()`;
- `shutdown()`.

## 6. Deferred Restricted Hooks

Файл: [src/deferred/restrictedPlaceholders.ts](../src/deferred/restrictedPlaceholders.ts)

Роль:
- безопасные эвристики/точки расширения transport/bootstrap поведения;
- не являются механизмом обхода policy.

Подключения:
- transport: `tunePacketTimingMaskingProfile()`, `tunePacketSizeMaskingProfile()`, `modifyHandshakeSignatureForStealth()`;
- bootstrap: `concealBootstrapControlPlaneBehavior()`, `selectOperationalFallbackForSpecificProvider()`.

## 7. Lab/Export

Файлы:
- [src/lab/harness.ts](../src/lab/harness.ts)
- [src/lab/report.ts](../src/lab/report.ts)
- [src/lab/pcap.ts](../src/lab/pcap.ts)
- [src/export/artifactPipeline.ts](../src/export/artifactPipeline.ts)

Роль:
- формирование lab report;
- экспорт telemetry/session artifacts;
- опциональный pcap capture и фиксация результата в analysis output.

## 8. Правила изменения

- новые hooks не должны обходить `LeakGuard` и `PolicyEngine`;
- любое расширение transport/stealth логики должно оставаться изолированным в transport/bootstrap слоях;
- изменение security-критичных контрактов должно сопровождаться обновлением:
  - [README.md](../README.md)
  - [docs/unimplemented-functions.md](./unimplemented-functions.md)
  - [docs/restricted-placeholders.md](./restricted-placeholders.md)
