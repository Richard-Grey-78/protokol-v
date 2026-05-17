# Технический проект: privacy-focused networking stack с защитой DNS, минимизацией утечек и безопасной деградацией

Дата: 15 марта 2026  
Статус: техническая спецификация v1  
Аудитория: инженер / разработчик  
Основание: [rf-internet-filtering-brief-2026-03.md](C:\Users\Richard\Desktop\проекты\protokol\rf-internet-filtering-brief-2026-03.md)

## 1. Назначение

Цель проекта - спроектировать сетевую систему, ориентированную на приватность, устойчивость к деградации сетевой среды и предотвращение утечек на стадиях запуска, работы и переподключения.

Проект не описывает эксплуатационные схемы обхода фильтрации в реальной сети. Его задача - задать инженерную архитектуру, инварианты безопасности и тестируемые требования для клиента, сервера и вспомогательных подсистем.

## 2. Цели системы

Система должна:

- обеспечивать защищенный сетевой путь для пользовательского трафика;
- предотвращать DNS-утечки в штатном и деградированном режимах;
- минимизировать утечки metadata через control plane;
- поддерживать несколько транспортных режимов через единый абстрактный слой;
- иметь fail-closed поведение при потере доверенного резолвинга или защищенного канала;
- одинаково корректно обрабатывать startup, steady state, reconnect и network handoff;
- позволять лабораторную проверку distinguishability и leak resistance.

## 3. Не-цели

Система не обязана:

- гарантировать обход блокировок у конкретного провайдера;
- содержать автоматический подбор рабочих конфигураций под конкретную сеть;
- зависеть от одного транспорта, одного резолвера или одного CDN;
- silently fallback на открытый DNS или прямой control-plane трафик.

## 4. Архитектурные принципы

- `Fail-closed by default`: при потере критической защиты функциональность ограничивается, а не упрощается.
- `DNS as invariant`: защита резолвинга обязательна, а не опциональна.
- `Control plane minimization`: система сокращает число внешних зависимостей и коррелируемых сетевых признаков.
- `Transport abstraction`: data plane не должен быть жёстко связан с одним способом переноса.
- `State-aware networking`: политика сети определяется текущим состоянием соединения.
- `Observability without leakage`: диагностика и метрики не должны создавать новую поверхность утечки.

## 5. Общая архитектура

```text
+---------------------+
| UI / Local API      |
+----------+----------+
           |
           v
+---------------------+
| Session Controller  |
+---+-------+-----+---+
    |       |     |
    v       v     v
+------+ +------+ +------------------+
|Policy| |Leak  | |Telemetry Manager |
|Engine| |Guard | |(local-first)     |
+--+---+ +--+---+ +------------------+
   |        |
   v        v
+---------------------+      +----------------------+
| Bootstrap Manager   |<---->| Secure DNS Manager   |
+----------+----------+      +----------+-----------+
           |                            |
           v                            |
+---------------------+                 |
| Tunnel Manager      |-----------------+
+----------+----------+
           |
           v
+---------------------+
| Transport Adapter   |
+----------+----------+
           |
           v
+---------------------+
| Remote Gateway      |
+---------------------+
```

## 6. Подсистемы

### 6.1 Session Controller

Центральный orchestrator жизненного цикла клиента.

Функции:

- запуск и остановка сессии;
- переходы между состояниями;
- координация bootstrap, DNS, tunnel и policy;
- обработка сетевых событий;
- инициирование reconnect;
- публикация состояния в UI/API.

Входы:

- запрос пользователя на запуск/остановку;
- сигналы о смене сети;
- статусы от DNS Manager, Tunnel Manager, Bootstrap Manager;
- решения Policy Engine.

Выходы:

- команды запуска/остановки подсистем;
- state updates;
- локальные события для Telemetry Manager.

### 6.2 Policy Engine

Policy Engine принимает решения при ошибках и деградации.

Функции:

- определять, разрешено ли продолжать сессию;
- определять, нужно ли переводить систему в degraded mode;
- блокировать fail-open сценарии;
- применять правила для split/full tunnel;
- централизованно обрабатывать поведение при недоступности trusted DNS.

Основные policy outcomes:

- `ALLOW`;
- `RETRY_SAFE`;
- `DEGRADE_LIMITED`;
- `BLOCK_UNTIL_SAFE`;
- `STOP_SESSION`.

### 6.3 Leak Guard

Leak Guard контролирует, не выходят ли за пределы защищенного пути критические типы трафика.

Контролируемые категории:

- DNS;
- update checks;
- bootstrap requests;
- telemetry upload;
- reconnect side traffic;
- IPv6 side-channel traffic.

Обязанности:

- проверять системные сетевые настройки до запуска сессии;
- контролировать post-connect политику маршрутизации;
- отслеживать запрещенные fallback;
- маркировать инциденты утечки для локального журнала.

### 6.4 Secure DNS Manager

Secure DNS Manager отвечает за доверенный резолвинг.

Функции:

- управление trusted resolvers;
- локальная политика для IPv4/IPv6;
- bootstrap trusted DNS;
- защита от silent fallback;
- выдача статуса `SAFE`, `DEGRADED`, `UNSAFE`.

Требования:

- единое поведение на startup, reconnect и steady state;
- отсутствие автоматического переключения на системный DNS без явного policy decision;
- одинаковый контроль для data plane и control plane.

### 6.5 Bootstrap Manager

Bootstrap Manager изолирует первый контакт.

Функции:

- минимизировать число сетевых зависимостей до установления сессии;
- получать минимально достаточные данные для старта;
- не допускать лишней телеметрии и update-активности до безопасного состояния;
- передавать в Session Controller только нормализованный статус bootstrap.

Требования:

- отделение bootstrap path от общего runtime path;
- минимизация числа доменов, endpoint'ов и инфраструктурных маркеров;
- отдельный timeout/policy path для bootstrap failures.

### 6.6 Tunnel Manager

Tunnel Manager - абстракция над защищенным туннелем.

Функции:

- управление жизненным циклом туннеля;
- выбор transport adapter;
- реакция на network handoff;
- поддержка reconnect;
- публикация состояния здоровья data plane.

Tunnel Manager не должен:

- напрямую решать policy-вопросы;
- самостоятельно менять DNS policy;
- silently менять поведение control plane.

### 6.7 Transport Adapter

Transport Adapter - интерфейсный слой между Tunnel Manager и конкретным транспортом.

Назначение:

- унифицировать запуск, остановку и health-check транспорта;
- скрыть детали конкретной реализации;
- позволить существование нескольких режимов без привязки клиента к одному transport family.

Базовый контракт адаптера:

- `init(config_ref) -> adapter_handle`
- `connect(adapter_handle) -> transport_status`
- `probe(adapter_handle) -> health_status`
- `suspend(adapter_handle) -> void`
- `resume(adapter_handle) -> transport_status`
- `shutdown(adapter_handle) -> void`

### 6.8 Telemetry Manager

Telemetry Manager должен быть local-first.

Функции:

- собирать локальные диагностические события;
- агрегировать метрики без передачи чувствительных деталей по умолчанию;
- поддерживать лабораторный режим с расширенным журналированием;
- исключать сетевую телеметрию до наступления безопасного состояния.

Принцип:

- никакая диагностическая польза не оправдывает утечку metadata.

### 6.9 Remote Gateway

Удаленный gateway - серверная часть data plane и минимального control plane.

Функции:

- принимать соединение от клиента;
- поддерживать ограниченный набор control-plane операций;
- публиковать состояние доступности;
- не раскрывать лишнюю инфраструктурную информацию;
- иметь минимальный внешний профиль.

## 7. Состояния системы

```text
IDLE
  -> PRECHECK
  -> BOOTSTRAP
  -> DNS_SAFE
  -> TUNNEL_CONNECTING
  -> ACTIVE
  -> DEGRADED
  -> RECONNECTING
  -> BLOCKED_UNSAFE
  -> STOPPED
```

### 7.1 Описание состояний

- `IDLE`: система не выполняет сетевых действий.
- `PRECHECK`: локальная проверка окружения, сетевых настроек и leak guard.
- `BOOTSTRAP`: получение минимально необходимых данных для запуска.
- `DNS_SAFE`: trusted DNS доступен и зафиксирован.
- `TUNNEL_CONNECTING`: идет установка data plane.
- `ACTIVE`: защищенный контур поднят, политика соблюдается.
- `DEGRADED`: часть функций ограничена, но инварианты безопасности соблюдены.
- `RECONNECTING`: повторная установка после потери сети или handoff.
- `BLOCKED_UNSAFE`: работа остановлена из-за риска fail-open.
- `STOPPED`: сессия завершена штатно.

### 7.2 Обязательные инварианты по состояниям

- В `BOOTSTRAP` и `RECONNECTING` не допускается открытый DNS fallback.
- В `DEGRADED` не допускается расширение metadata exposure по сравнению с `ACTIVE`.
- Переход в `BLOCKED_UNSAFE` обязателен при потере trusted DNS без безопасной альтернативы.
- `Telemetry Manager` не должен инициировать внешние обращения из `PRECHECK`, `BOOTSTRAP` и `BLOCKED_UNSAFE`.

## 8. Контракты между подсистемами

### 8.1 Session Controller -> Policy Engine

Вход:

- `network_event`
- `dns_status`
- `tunnel_status`
- `bootstrap_status`
- `leak_signal`

Выход:

- `policy_decision`
- `session_constraints`

### 8.2 Session Controller -> Secure DNS Manager

Вход:

- `bootstrap_context`
- `network_profile`
- `session_mode`

Выход:

- `dns_state`
- `resolver_health`
- `unsafe_reason`

### 8.3 Session Controller -> Tunnel Manager

Вход:

- `session_constraints`
- `dns_state`
- `transport_preferences`

Выход:

- `connect_result`
- `health_state`
- `reconnect_hint`

### 8.4 Leak Guard -> Session Controller

Выход:

- `LEAK_NONE`
- `LEAK_SUSPECTED`
- `LEAK_CONFIRMED`
- `POLICY_VIOLATION`

## 9. Требования к DNS-защите

### 9.1 Функциональные требования

- Система должна использовать только доверенный путь резолвинга после перехода в активное состояние.
- Система должна блокировать неявный откат на локальный системный resolver.
- Система должна одинаково защищать IPv4 и IPv6.
- Система должна применять одинаковые ограничения для bootstrap, runtime и reconnect.
- Система должна поддерживать локальную верификацию отсутствия DNS-утечек.

### 9.2 Нефункциональные требования

- Изменение network profile не должно временно открывать DNS.
- Потеря preferred transport не должна изменять DNS policy.
- Логирование не должно содержать лишних доменных данных по умолчанию.

### 9.3 Ошибочные сценарии

- trusted resolver недоступен;
- dual-stack mismatch;
- смена сети во время reconnect;
- race condition между system resolver и trusted resolver;
- локальный firewall/NAT ломает часть трафика.

## 10. Требования к control plane

- До безопасного состояния запрещены лишние update/discovery обращения.
- Control plane должен быть минимальным по числу endpoint'ов.
- Client identity не должна раскрываться шире необходимого.
- Update subsystem должен работать отдельно от runtime session policy.
- Диагностические вызовы должны иметь явный policy gate.

## 11. Требования к серверной части

- Сервер должен иметь минимальный внешний API.
- Сервер должен разделять data plane и administrative plane.
- Сервер должен публиковать health state без избыточных инфраструктурных деталей.
- Сервер должен поддерживать ротацию конфигурации и ключевого материала через отдельный безопасный workflow.
- Сервер не должен требовать постоянной телеметрии от клиента для базовой работы.

## 12. Рекомендуемая структура проекта

```text
/client
  /app
  /session
  /policy
  /dns
  /bootstrap
  /tunnel
  /transport
  /leakguard
  /telemetry
  /platform

/server
  /gateway
  /control
  /health
  /config

/shared
  /contracts
  /state
  /events
  /types

/lab
  /captures
  /profiles
  /faults
  /analysis
  /reports

/docs
  architecture.md
  threat-model.md
  dns-requirements.md
  test-matrix.md
```

## 13. Очередность реализации

### Этап 1. Core state machine

- реализовать Session Controller;
- зафиксировать state model;
- определить события и контракты между подсистемами;
- включить basic Leak Guard prechecks.

### Этап 2. Secure DNS baseline

- внедрить Secure DNS Manager;
- реализовать trusted resolver policy;
- зафиксировать fail-closed поведение;
- покрыть startup/reconnect сценарии.

### Этап 3. Tunnel abstraction

- создать Tunnel Manager;
- реализовать базовый Transport Adapter interface;
- подключить health probing;
- покрыть network handoff.

### Этап 4. Bootstrap isolation

- отделить bootstrap path;
- минимизировать control-plane зависимости;
- запретить раннюю сетевую телеметрию;
- связать bootstrap и policy decisions.

### Этап 5. Lab harness

- собрать локальный стенд;
- настроить packet capture;
- подготовить fault injection сценарии;
- внедрить test matrix и leak validation.

## 14. Матрица тестирования

### 14.1 Functional

- холодный старт без утечек;
- штатное подключение;
- штатное отключение;
- reconnect после потери сети;
- смена сети между Wi-Fi и mobile hotspot;
- restart приложения в активной сессии;
- split tunnel и full tunnel policy validation.

### 14.2 DNS Safety

- потеря trusted resolver;
- race на startup;
- IPv6-only окружение;
- dual-stack с частичным отказом;
- DNS during reconnect;
- DNS under packet loss;
- отсутствие silent fallback.

### 14.3 Leak Resistance

- update path не уходит мимо политики;
- telemetry path не уходит до safe state;
- bootstrap path минимален и предсказуем;
- reconnect не создает дополнительный side traffic;
- degraded mode не расширяет metadata exposure.

### 14.4 Resilience

- packet loss;
- jitter;
- latency spike;
- UDP impairment;
- network handoff;
- intermittent resolver failure;
- temporary server unavailability.

## 15. Критерии приемки

- Система не делает открытый DNS fallback без явного policy decision.
- Startup, reconnect и degraded mode соблюдают те же DNS-инварианты, что и active mode.
- Потеря безопасного резолвинга переводит систему в ограниченное состояние, а не в fail-open.
- Leak Guard способен детектировать policy violations и блокировать сессию.
- Control plane минимален и не инициирует лишние внешние обращения.
- Архитектура допускает замену transport adapter без переделки Session Controller и DNS Manager.
- Lab harness позволяет воспроизводимо проверять leak resistance и state transitions.

## 16. Основные риски

- слишком тесная связка control plane и data plane;
- попытка "временно" разрешить fail-open ради удобства;
- разный код для startup и reconnect, приводящий к утечкам;
- игнорирование IPv6 как отдельной поверхности;
- диагностические функции, которые сами создают metadata exposure;
- чрезмерная зависимость от одного внешнего поставщика инфраструктуры.

## 17. Следующий инженерный шаг

После этой спецификации логично подготовить три связанных артефакта:

1. `threat-model.md` с перечнем наблюдаемых поверхностей и инвариантов.
2. `contracts.md` с событиями, интерфейсами и состояниями.
3. `test-matrix.md` с конкретными лабораторными сценариями и ожидаемыми результатами.

Этот документ можно использовать как базу для старта реализации или для декомпозиции задач на отдельные модули.
