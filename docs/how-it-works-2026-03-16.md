# Как сейчас работает проект (подробно и простым языком)

Дата: 16 марта 2026

## 1. Кратко: что уже работает

Проект сейчас работает как локальный клиентский агент с fail-closed логикой и production-like прогоном.

Подтверждено на вашей машине:

- стабильный серверный endpoint `147.93.41.68:7443`;
- стабильный клиентский запуск;
- production-run `200/200` успешных стартов без блокировок и падений;
- versioned артефакты и integrity-проверки.

## 2. Из чего состоит система

### 2.1 Клиентская часть (в этом репозитории)

Клиентский агент включает:

- `SessionController` (оркестратор жизненного цикла);
- `SecureDnsManager` (проверки DNS и policy соответствия);
- `LeakGuard` (preflight/runtime проверки утечек);
- `BootstrapManager` (загрузка bundle и подготовка runtime config);
- `TunnelManager` (retry/backoff/circuit-breaker + diagnostics);
- transport adapters (`tcp-probe`, `http-probe`);
- telemetry + экспорт артефактов.

### 2.2 Серверная часть (внешний endpoint)

Для текущей схемы нужен только доступный endpoint, к которому клиент проверочно подключается:

- `tcp-probe` на `host:port` (сейчас `147.93.41.68:7443`);
- опционально `http-probe` endpoint.

Сервер разворачивается скриптом:

- `scripts/deploy_server.sh`

## 3. Как идёт запуск сессии

При `npm run demo` выполняется следующий цикл:

1. `PRECHECK`
   - `LeakGuard.runPreflightChecks(profile)`.
2. `BOOTSTRAP`
   - загрузка bootstrap config.
3. DNS этап
   - `SecureDnsManager.initialize()`;
   - fallback/parity проверки.
4. `TUNNEL_CONNECTING`
   - `TunnelManager.connect()` с retry/backoff/circuit-breaker.
5. Runtime проверки
   - `verifyRuntimePaths()`;
   - policy решение (`ALLOW/DEGRADE/BLOCK`).
6. Финальное состояние
   - `ACTIVE`, `DEGRADED` или `BLOCKED_UNSAFE`.

## 4. Что означают статусы

- `ACTIVE`
  - безопасный DNS;
  - tunnel `UP`;
  - leak-check `LEAK_NONE`.
- `DEGRADED`
  - частично рабочее состояние (например network-change снизил доступность);
  - fail-closed не нарушен.
- `BLOCKED_UNSAFE`
  - policy блокирует продолжение;
  - сессия откатывается в безопасное состояние.

## 5. Конфигурация, которую важно понимать

### 5.1 Transport endpoint

Файл: `bootstrap-bundle.json`

Сейчас используется:

- тип: `tcp-probe`;
- host: `147.93.41.68`;
- port: `7443`.

### 5.2 Источник bootstrap

Файл: `bootstrap-sources.json`

Сейчас используется локальный bundle (`localPath`).

### 5.3 Network policy

Файл: `network-policy.json`

Критично:

- trusted resolvers включают реально наблюдаемые в вашей сети DNS;
- добавлены `ignoredResolverInterfaces`:
  - `VMware Network Adapter VMnet1`;
  - `VMware Network Adapter VMnet8`.

Это позволило не ломать проверку leak в окружении с виртуальными адаптерами.

## 6. Надежность транспорта

`TunnelManager` сейчас умеет:

- повторные попытки подключения (`maxConnectAttempts`);
- backoff между попытками;
- circuit-breaker при серии ошибок;
- cooldown и восстановление после breaker.

Также собирается диагностика:

- latency;
- jitter;
- error taxonomy (`timeout`, `circuit_open`, `init_error`, и т.д.);
- статистика попыток.

## 7. Логирование и артефакты

### 7.1 Telemetry

События имеют:

- `eventId`;
- `timestamp`;
- `level`;
- `category`;
- `data` (структурированные метаданные).

### 7.2 Schema versioning

Артефакты versioned:

- telemetry schema `2.0.0`;
- artifact schema `2.0.0`;
- lab report schema `2.0.0`.

### 7.3 Integrity

Экспорт включает:

- `integrity.algorithm = sha256`;
- `integrity.payloadSha256`;
- `integrity.payloadBytes`.

Есть проверка целостности при формировании артефактов.

## 8. Как запускать

### 8.1 Быстрый локальный запуск

```powershell
npm run check
npm run build
npm run demo
```

### 8.2 Smoke-run

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\run_smoke.ps1 -Iterations 30 -DelaySeconds 3 -SkipBuild
```

### 8.3 Production-like run (single host)

```powershell
npm run prod-check
```

Быстрый вариант:

```powershell
npm run prod-check:quick
```

## 9. Где смотреть результаты

### 9.1 Smoke

- `logs/smoke/<timestamp>/summary.json`
- `logs/smoke/<timestamp>/run-XXX.log`

### 9.2 Production

- `logs/production/<timestamp>/summary.json`
- `logs/production/<timestamp>/console.log`
- `logs/production/<timestamp>/telemetry-events.ndjson`

### 9.3 Экспорт артефактов

- `exports/session-artifact-*.json`
- `exports/telemetry-*.json`
- `exports/manifest.json`

### 9.4 Lab

- `lab/reports/lab-report-*.json`
- `lab/analysis/analysis-*.json`

## 10. Что считать нормой

Для текущего single-host baseline:

- `failures = 0`;
- `blocked = 0`;
- `success` максимально близко к `iterations` (сейчас подтверждено `200/200`).

## 11. Что ещё не “финал”

Система уже рабочая и стабильная для текущего сценария, но как следующий шаг логично:

- оформить эксплуатационный runbook (инциденты, rollback, алерты);
- при необходимости расширить server-side инфраструктуру beyond probe endpoints;
- добавить более строгую длительную наблюдаемость (SLO/alert thresholds).
