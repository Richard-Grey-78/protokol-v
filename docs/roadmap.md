# Roadmap реализации

Дата: 15 марта 2026

## Цель

Этот roadmap задает практическую очередность разработки для текущего skeleton-проекта.

Он разделяет:

- безопасно реализуемые части;
- инфраструктурные задачи;
- отложенные placeholder-направления.

## Этап 1. Привести skeleton в рабочее состояние

Цель:

- сделать проект компилируемым и удобным для локальной разработки.

Задачи:

- установить TypeScript toolchain;
- прогнать `tsc --noEmit`;
- исправить возможные типовые ошибки;
- добавить минимальный `demo` entrypoint;
- проверить, что state machine проходит базовый сценарий `IDLE -> ACTIVE/DEGRADED -> STOPPED`.

Результат:

- проект собирается;
- все текущие модули связаны корректно;
- каркас пригоден для дальнейшего наращивания.

## Этап 2. Реализовать базовый Session Flow

Цель:

- довести `SessionController` до предсказуемого поведения.

Задачи:

- расширить state transitions;
- добавить обработку ошибок и rollback;
- добавить явную реакцию на `BLOCK_UNTIL_SAFE`;
- покрыть `onNetworkChange()` и `stop()` тестами;
- зафиксировать переходы для `DEGRADED` и `BLOCKED_UNSAFE`.

Результат:

- есть надежный жизненный цикл сессии;
- политика деградации централизована.

## Этап 3. Реализовать безопасный DNS baseline

Цель:

- сделать `SecureDnsManager` и `LeakGuard` первыми реально полезными компонентами.

Задачи:

- реализовать локальную проверку resolver state;
- реализовать проверку route/resolver consistency;
- добавить `assertNoFallback()` с platform-specific адаптерами;
- ввести отдельные проверки для IPv4/IPv6;
- покрыть startup и reconnect сценарии.

Результат:

- появляется реальная ценность по части DNS leak prevention;
- проект получает первый рабочий security-critical модуль.

Статус:

- базовая версия этапа выполнена;
- следующий подэтап: конфигурируемый policy loader и единый диагностический отчет.

## Этап 4. Добавить локальную диагностику и lab-only тестирование

Цель:

- сделать систему измеримой и проверяемой.

Задачи:

- расширить `TelemetryManager`;
- реализовать `exportLabReport()`;
- добавить локальные audit events;
- собрать `test-matrix` в исполняемом виде;
- подготовить lab harness для controlled tests.

Результат:

- можно воспроизводимо проверять startup, reconnect, degraded mode и leak scenarios.

## Этап 5. Реализовать реальный Transport Adapter

Цель:

- заменить `NullTransportAdapter` на реальный, но безопасно интегрированный транспортный backend.

Задачи:

- выбрать transport abstraction boundary;
- реализовать `connect / probe / resume / shutdown`;
- встроить health reporting;
- не смешивать transport code с policy и DNS logic;
- покрыть transport lifecycle тестами.

Результат:

- tunnel layer становится функциональным;
- архитектура сохраняет модульность.

## Этап 6. Укрепить Bootstrap Manager и control plane

Цель:

- минимизировать bootstrap exposure и сделать запуск более надежным.

Задачи:

- формализовать bootstrap bundle;
- реализовать валидацию bootstrap-данных;
- отделить runtime policy от update/discovery logic;
- запретить раннюю сетевую телеметрию;
- связать bootstrap failures с `PolicyEngine`.

Результат:

- снижается риск утечек на старте;
- control plane становится предсказуемее.

## Этап 7. Закрыть документацию для разработчика

Цель:

- превратить текущий набор документов в полноценный implementation pack.

Задачи:

- актуализировать `contracts.md`;
- поддерживать в актуальном виде `unimplemented-functions.md`;
- обновлять `restricted-placeholders.md`;
- добавить `threat-model.md`;
- добавить `test-matrix.md`.

Результат:

- новый разработчик может быстро войти в проект;
- архитектурные решения не теряются.

## Отложенные направления

Это направления, которые в текущем проекте реализованы на baseline-уровне и требуют production-grade усиления:

- adaptive transport-profile tuning;
- handshake signature modification;
- packet timing masking;
- packet size masking;
- provider-specific fallback selection;
- bootstrap/control-plane concealment.

Связанные файлы:

- [src/deferred/restrictedPlaceholders.ts](../src/deferred/restrictedPlaceholders.ts)
- [docs/restricted-placeholders.md](./restricted-placeholders.md)

## Рекомендуемый следующий шаг

Лучший следующий шаг для этого репозитория:

1. усилить platform hardening для DNS/route enforcement;
2. расширить transport matrix и recovery-стратегии;
3. углубить lab capture/analysis и автоматические regression-checks.
