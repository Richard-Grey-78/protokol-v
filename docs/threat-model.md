# Threat Model

Дата: 15 марта 2026

## Назначение

Этот документ фиксирует модель угроз для текущего skeleton-проекта.

Фокус:

- DNS leaks;
- route leaks;
- metadata exposure через control plane;
- fail-open поведение при деградации;
- рассинхронизация между системным сетевым состоянием и локальной policy-моделью.

## Активы

- пользовательский трафик;
- DNS metadata;
- resolver policy;
- route state;
- bootstrap state;
- локальная telemetry;
- session lifecycle state.

## Предполагаемые угрозы

### 1. DNS fallback

Риск:

- система начинает использовать нежелательные системные резолверы;
- происходит раскрытие запросов вне ожидаемого policy path.

Текущая защита:

- `SecureDnsManager.assertNoFallback()`;
- trusted/ignored resolver policy;
- `SessionController` переводит систему в `BLOCKED_UNSAFE` через `POLICY_VIOLATION`.

### 2. Route inconsistency

Риск:

- resolver interface и active default routes расходятся;
- возникает side-path для утечки.

Текущая защита:

- `LeakGuard.verifyRuntimePaths()`;
- `NetworkDiagnosticsReport`;
- блокировка при `POLICY_VIOLATION`.

### 3. IPv6 side path

Риск:

- IPv6 resolver path существует без ожидаемого default route или policy parity;
- часть трафика уходит мимо ожидаемого контура.

Текущая защита:

- `LeakGuard.inspectIpv6LeakPaths()`;
- проверка `hasIpv6DefaultRoute`.

### 4. Unsafe degraded mode

Риск:

- система при деградации открывает больше metadata, чем в штатном режиме;
- `DEGRADED` используется вместо корректной блокировки.

Текущая защита:

- `PolicyEngine`;
- разделение `LEAK_SUSPECTED` и `POLICY_VIOLATION`;
- `SessionController.resolveConnectedState()`.

### 5. Bootstrap exposure

Риск:

- bootstrap path содержит лишние сетевые зависимости;
- деградация на старте создаёт утечку metadata.

Текущее состояние:

- частично закрыто архитектурно;
- полноценная реализация ещё отложена.

## Границы доверия

- локальная машина доверяется частично;
- системное сетевое состояние считается потенциально небезопасным до проверки;
- network policy файл считается локальным конфигом, но не источником абсолютной истины;
- PowerShell adapter считается техническим механизмом чтения состояния, а не доверенным security boundary.

## Инварианты

- `POLICY_VIOLATION` не должен переходить в `ACTIVE`.
- `LEAK_SUSPECTED` может привести только к `DEGRADED`, а не к `ACTIVE`.
- `UNSAFE` DNS не должен сосуществовать с активной сессией.
- локальная telemetry не должна требовать внешней отправки.
- все lab-only отчёты должны писаться только локально.

## Оставшиеся риски

- нет полноценного bootstrap hardening;
- нет реального transport backend;
- Windows-oriented inspector пока не абстрагирован под другие платформы;
- DNS policy пока определяется статическим файлом и системным снимком, без runtime reloading;
- нет отдельного threat model для control-plane endpoints.
