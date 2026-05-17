# Аналитический brief: фильтрация и блокировки интернет-трафика в РФ и безопасные направления повышения устойчивости протоколов

Дата: 15 марта 2026  
Аудитория: инженер / разработчик  
Статус: исследовательский документ, не эксплуатационное руководство

## 1. Executive Summary

По открытым и относительно свежим источникам, доступным на 15 марта 2026 года, российская система фильтрации интернета стала более централизованной, более протокольно-осведомленной и менее завязанной только на классический реестр доменов. В практическом смысле речь уже давно идет не только о блокировке сайтов, но и о управлении транспортом: throttling, TLS/SNI-интерференция, DNS-манипуляция, selective app blocking, ограничения на VPN-экосистему, давление на магазины приложений и инфраструктурных провайдеров.

Наиболее устойчивая картина по источникам выглядит так:

- TSPU/DPI внедрены широко и используются как для централизованно координируемых блокировок, так и для throttling.
- Веб- и app-блокировки часто срабатывают на стадии TLS после `ClientHello`, что согласуется с SNI/TLS-level detection и вмешательством на handshake-этапе.
- DNS остается отдельной поверхностью контроля: важны не только plain DNS-запросы, но и bootstrap зависимость защищенного резолвинга.
- Блокировки все чаще направлены не только на конечные сервисы, но и на инфраструктуру обхода: VPN-приложения, хостинг, CDN, ECH, каналы распространения и обновлений.
- Состояние "протокол X пока работает" нельзя считать устойчивым свойством. Это time-sensitive характеристика, зависящая от провайдера, региона, режима сети, transport profile, bootstrap-цепочки и текущих сигнатур DPI.

Практический вывод для разработки такой: устойчивость больше нельзя строить вокруг одной идеи "скрыть VPN-пакет". Нужен дизайн, который одновременно снижает заметность transport/control-plane, минимизирует DNS-утечки, fail-closed обрабатывает деградацию защищенного резолвинга и уменьшает коррелируемость bootstrap/update-поведения.

## 2. Что подтверждают источники на март 2026

| Метод ограничения | Что наблюдает/использует оператор фильтрации | Что подтверждают источники | Последствие для протоколов |
| --- | --- | --- | --- |
| DNS manipulation / resolver control | Домен, резолвер, ответ, bootstrap-path | OONI и RKS фиксируют DNS-блокировки и возврат известных censorship IP | Утечки возникают до туннеля и при fallback |
| IP/ASN blocking | IP-адрес, диапазон, инфраструктурный провайдер | Источники описывают давление на foreign hosting/CDN и блокировку/деградацию доступа к инфраструктуре | Сам по себе "чистый" протокол не спасает при заметной инфраструктуре |
| TLS/SNI interference | `ClientHello`, SNI, признаки TLS | OONI регулярно видит timeout/RST после `ClientHello`; Censored Planet и HRW описывают SNI-triggered blocking | Узкий и повторяемый handshake-профиль становится точкой детекта |
| Protocol fingerprinting | Тип транспорта, packet shape, регулярность handshake/keepalive | Censored Planet и академические работы показывают практичность детекта по size/timing/sequence | Простая "обфускация содержимого" недостаточна |
| Throttling | Сервисный признак, SNI, protocol family, destination behavior | Freedom House, HRW, Cloudflare и Censored Planet фиксируют throttling YouTube, Cloudflare-сервисов и mobile/fixed outages | Деградация может быть не бинарной, а частичной и асимметричной |
| App / distribution blocking | Приложение, store listing, update channels | Access Now и медиа-источники фиксируют удаление VPN apps и правовое давление | Устойчивость зависит не только от туннеля, но и от supply chain |
| Selective mobile/fixed shutdowns | Регион, тип доступа, белые списки | Freedom House и AP описывают отключения/ограничения mobile Internet и подготовку к более селективному доступу | Нужно проектировать поведение при частичной связности и whitelisting risk |

Ключевой operational reality на 15 марта 2026:

- Freedom House в отчете `Freedom on the Net 2025` пишет, что в период с 1 июня 2024 по 31 мая 2025 интернет-свобода в РФ снизилась еще сильнее, а authorities расширили throttling и тесты "суверенного интернета".
- OONI в декабрьском отчете 2024 года показывает для России массовые блокировки независимых медиа с преобладанием TLS interference, DNS manipulation и централизованно согласованного поведения на разных сетях.
- Human Rights Watch в отчете от 30 июля 2025 года прямо описывает TSPU как государственно разворачиваемую систему DPI-контроля трафика с возможностью централизованного и непрозрачного управления блокировками.
- Cloudflare публично сообщал, что с 9 июня 2025 года российские ISP throttled доступ к сервисам, защищенным Cloudflare; по их данным, пользователю мог отдаваться только первый небольшой кусок контента, что делало сайты практически неработоспособными.
- Freedom House и HRW отдельно фиксируют эпизоды давления на ECH и Cloudflare, а также блокировки/ограничения Signal, Viber, Discord, Telegram, WhatsApp и других encrypted messaging services.

## 3. Техническая модель детекта

### 3.1 DNS и bootstrap

Для разработчика DNS-проблема в 2026 году выглядит шире, чем "нельзя использовать системный DNS".

Нужно учитывать как минимум пять точек наблюдаемости:

1. Первичный bootstrap до поднятия защищенного канала.
2. Fallback на системный/локальный резолвер при ошибках.
3. Split-tunnel сценарии, где часть запросов уходит в обход туннеля.
4. Discovery/update трафик, который сам требует резолвинга.
5. Поведение при деградации DoH/DoT или недоступности доверенного резолвера.

Основной инженерный вывод: DNS leak prevention должен быть инвариантом с fail-closed семантикой, а не удобной опцией.

### 3.2 Transport-level признаки

Даже если payload скрыт, различимость создают:

- предпочтение UDP или TCP;
- узкий диапазон размеров пакетов;
- характер burstiness;
- стабильные интервалы keepalive;
- предсказуемый retry pattern;
- fragmentation / MTU side effects.

Исследования Censored Planet 2024-2025 годов особенно неприятны тем, что показывают: даже при наличии обфускации трафик можно различать по побочным признакам, включая timing и nested handshake patterns.

### 3.3 TLS / QUIC уровень

Для TLS/QUIC детект может использовать:

- SNI;
- повторяемый `ClientHello`;
- JA3-like и смежные fingerprint-подходы;
- ALPN и feature profile;
- наличие или отсутствие ECH;
- нетипичную регулярность коротких tunnel handshakes.

Практическое значение ECH-истории в РФ: сама попытка скрыть destination metadata уже стала детектируемой и местами наказываемой поверхностью, а не "бесплатным" улучшением приватности.

### 3.4 Tunnel behavior

Для туннелей и VPN-подобных протоколов критичны:

- характер начального рукопожатия;
- повторяемые response/ack шаблоны;
- endpoint stickiness;
- rekey/keepalive cadence;
- очевидная асимметрия "клиент -> удаленный хост -> сразу стабильный поток".

Это означает, что устойчивость к блокировкам больше не равна "изменить несколько байт handshake". DPI выигрывает, если профиль трафика остается стабильным в целом.

### 3.5 Control plane

Очень часто детект и подавление идут не по data plane, а по control plane:

- обновления клиента;
- bootstrap API;
- discovery домены;
- telemetry;
- сертификатная и CDN-зависимость;
- использование узнаваемых IP-пулов и популярных VPS-площадок.

Если control plane легко коррелируется с tunneling-системой, "скрытый" data plane теряет часть смысла.

## 4. Сравнение семейств протоколов

Важно: таблица ниже не является рейтингом "что точно работает". Она описывает наблюдаемые поверхности и риски деградации.

| Семейство | Основные поверхности детекта | Сильные стороны | Слабые стороны | Риск деградации при ужесточении DPI | DNS / bootstrap риск |
| --- | --- | --- | --- | --- | --- |
| Классический WireGuard | Узкий UDP-профиль, характерный handshake, keepalive cadence, endpoint stability | Высокая производительность, простота, зрелые реализации | Поведение часто слишком узнаваемо для активного DPI | Высокий | Средний/высокий, если bootstrap не защищен |
| AmneziaWG и модифицированные WireGuard-подходы | Все еще видимый transport profile, control-plane зависимости, повторяемость на больших выборках | Лучше базового WG по заметности, практичен для self-hosted сценариев | Публичные данные противоречивы и быстро меняются; отсутствие тотального блока не равно устойчивости | Средний/высокий, зависит от реализации и среды | Средний/высокий |
| TLS-based tunneling / proxy families | TLS-over-TLS, `ClientHello` profile, ALPN, timing, nested handshakes | Легче слиться с обычным web ecosystem на высоком уровне | Современные методы уже умеют ловить encapsulated TLS side channels | Средний/высокий | Средний |
| QUIC-based approaches | QUIC fingerprint, UDP handling, handshake regularity, HTTP/3 profile | Потенциально лучше маскируются в современном web traffic | QUIC сам по себе стал объектом внимания и может throttled/blocked | Средний | Средний |
| Domain-front-like / CDN-mediated patterns | CDN choice, frontability limits, policy side effects, collateral patterns | Иногда снижают различимость destination | Сильно зависят от внешних провайдеров и быстро ломаются политикой платформ | Высокий | Средний |

Отдельно по AmneziaWG:

- Официальные материалы Amnezia позиционируют AmneziaWG как WireGuard-производный протокол со "stealth layer".
- Публичные пользовательские сигналы по России в 2025-2026 годах противоречивы: в одних сетях/периодах решения на базе AmneziaWG продолжали работать, в других фиксировались отказы и необходимость обновления клиента/параметров.
- Поэтому корректная инженерная позиция не "AmneziaWG не блокируется", а "AmneziaWG может временно снижать отличимость по сравнению с базовым WireGuard, но его надо оценивать как подвижную цель".

## 5. Безопасные направления улучшения дизайна

Ниже перечислены направления, которые можно реализовывать на уровне архитектуры и требований, не превращая документ в инструкцию по обходу блокировок.

### 5.1 Снижать отличимость системы целиком, а не только handshake

Приоритетный сдвиг: считать угрозой не один пакет и не одну сигнатуру, а суммарный профиль сессии.

Это означает:

- меньше стабильных packet-size и timing сигнатур;
- меньше жестко повторяемых keepalive/reconnect pattern;
- меньше наблюдаемой корреляции между launch клиента, DNS, bootstrap и data plane;
- меньше "своих" уникальных признаков в control plane.

### 5.2 Разделять transport privacy и routing privacy

Нужна архитектура, где отдельно анализируются:

- скрытие отличимости транспортного канала;
- защита маршрутизации и destination metadata;
- защита резолвинга;
- защита control plane.

Ошибка многих дизайнов: считать, что скрытый handshake автоматически решает и DNS, и обновления, и fallback.

### 5.3 Делать DNS-leak prevention обязательным свойством

Рекомендуемые требования к системе:

- полный запрет неявного отката на открытый DNS;
- гарантированное покрытие startup, reconnect и error paths;
- единая логика для IPv4 и IPv6;
- одинаковая защита для normal mode и degraded mode;
- явное разделение trusted resolver bootstrap и обычного резолвинга;
- телеметрия утечек только локально или с безопасной агрегацией, без новых корреляционных маркеров.

### 5.4 Уменьшать bootstrap exposure

Самый слабый момент многих систем не data plane, а "первый контакт".

На уровне требований нужно:

- минимизировать количество bootstrap-доменов и сетевых зависимостей;
- устранять лишнюю телеметрию до поднятия защищенного канала;
- уменьшать зависимость от одного CDN, одного хостера или одного публичного резолвера;
- проектировать деградацию без перехода на более заметный путь по умолчанию.

### 5.5 Проектировать fail-closed поведение

Если защищенный резолвинг или безопасный transport недоступен, безопаснее:

- явно деградировать функциональность;
- сообщать о состоянии;
- не открывать "временно" обычный DNS или прямой control-plane трафик без осознанного выбора пользователя/администратора.

### 5.6 Сокращать observable metadata

На практике это означает:

- меньше постоянных доменных имен, жестко связанных с продуктом;
- меньше уникальных update/discovery endpoint-паттернов;
- меньше стабильных сертификатных и инфраструктурных маркеров;
- меньше server-side поведения, по которому продукт узнается даже без разбора payload.

### 5.7 Что не делать

- Не полагаться на один transport как на "серебряную пулю".
- Не использовать один публичный резолвер как единственную точку отказа.
- Не считать, что изменение нескольких полей в handshake достаточно.
- Не строить устойчивость только на payload obfuscation без учета timing/size/control-plane.
- Не интерпретировать локальное отсутствие блокировки как долгосрочную устойчивость.
- Не игнорировать legal/distribution risk: app store, update delivery, onboarding и документация тоже являются поверхностями подавления.

## 6. DNS leak prevention requirements

Ниже набор требований, который можно использовать как инженерный baseline.

### Обязательные свойства

1. Никакой открытый DNS вне защищенного пути по умолчанию.
2. Никакой silent fallback на системный resolver.
3. Startup path и reconnect path должны быть покрыты теми же правилами, что и steady state.
4. IPv6 не должен становиться "боковым выходом" для утечки.
5. Split tunnel, если он вообще поддерживается, должен иметь явно проверяемую модель исключений.
6. При недоступности защищенного резолвера поведение должно быть fail-closed, а не fail-open.

### Нежелательные паттерны

- bootstrap через один жестко заданный публичный resolver;
- разные пути резолвинга для UI, update subsystem и tunnel subsystem;
- утечки при captive portal, packet loss, timeout и reconnect storm;
- прозрачный fallback к локальному DNS на мобильных сетях или dual-stack конфигурациях.

### Минимальные сценарии проверки

- холодный старт клиента;
- реконнект после смены сети;
- пропадание защищенного резолвера;
- UDP impairment;
- IPv6-only и dual-stack сценарии;
- split/full tunnel;
- обновление клиента;
- временная недоступность bootstrap endpoint.

## 7. Лабораторный R&D-план

Этот блок безопасен только как controlled-environment research plan. Он нужен, чтобы оценивать distinguishability и leak surface, а не для разворачивания обхода в реальной сети.

### 7.1 Стенд

Нужен стенд с:

- несколькими клиентскими профилями;
- контролируемым серверным endpoint;
- packet capture на обеих сторонах;
- генерацией обычного web traffic для сравнения;
- fault injection для packet loss, latency, jitter, DNS failure, UDP degradation.

### 7.2 Что измерять

- packet length distribution;
- inter-packet timing;
- burstiness;
- handshake repeatability;
- keepalive cadence;
- reconnect signature;
- DNS path visibility;
- bootstrap exposure;
- долю control-plane обращений вне защищенного канала.

### 7.3 Сценарии

1. Full tunnel baseline.
2. Split tunnel baseline.
3. Startup до установления защищенного канала.
4. Reconnect после потери сети.
5. Потеря trusted DNS.
6. Потеря preferred transport.
7. High-loss / high-jitter.
8. IPv4-only, IPv6-only и dual-stack.
9. Сравнение поведения разных семейств протоколов при одинаковом пользовательском трафике.

### 7.4 Метрики

- distinguishability от обычного web/app traffic;
- leak rate;
- bootstrap exposure count;
- survivability under impairment;
- доля fail-open событий;
- объем наблюдаемой product-specific metadata;
- collateral-risk profile.

## 8. Acceptance checklist

- DNS не утекает на старте, при reconnect и при ошибках.
- Нет silent fallback на открытый DNS.
- Keepalive и reconnect не формируют узкий и легко повторяемый профиль.
- Потеря предпочитаемого транспорта не раскрывает больше metadata, чем штатный режим.
- Update/discovery subsystem не делает лишних внешних обращений мимо защищенного пути.
- Поведение в dual-stack не создает отдельный канал утечки.
- Наблюдаемая инфраструктурная сигнатура продукта минимизирована.

## 9. Итоговые выводы

На март 2026 года проблема в РФ выглядит так: фильтрация стала многослойной и все чаще нацелена не только на контент, но и на саму возможность построить приватный канал связи. Поэтому инженерная стратегия должна смещаться от "найти протокол, который сегодня не блокируют" к "снизить общую наблюдаемость системы и убрать утечки на всех стадиях жизненного цикла соединения".

Самые перспективные направления не сводятся к одному новому handshake:

- строить систему с минимальным control-plane следом;
- проектировать DNS protection как обязательное свойство;
- уменьшать стабильность packet/timing signatures;
- закладывать несколько транспортных режимов без единой точки отказа;
- считать текущее отсутствие блокировки временным состоянием, а не гарантией.

Если следующий шаг нужен именно как инженерный артефакт, логичное продолжение этого brief'а - отдельная спецификация требований к клиенту/серверу и матрица тестов для controlled lab evaluation.

## 10. Sources

Актуальные и использованные источники:

1. OONI, `Censorship Chronicles: The systematic suppression of independent media in Russia`, 9 декабря 2024: <https://ooni.org/post/2024-russia-report/>
2. OONI Explorer, Russia overview, доступ проверен в марте 2026: <https://explorer.ooni.org/country/RU>
3. Freedom House, `Freedom on the Net 2025: Russia`, охват периода 1 июня 2024 - 31 мая 2025: <https://freedomhouse.org/country/russia/freedom-net/2025>
4. Human Rights Watch, `Disrupted, Throttled, and Blocked: State Censorship, Control, and Increasing Isolation of Internet Users in Russia`, 30 июля 2025: <https://www.hrw.org/report/2025/07/30/disrupted-throttled-and-blocked/state-censorship-control-and-increasing-isolation>
5. Censored Planet / IMC 2022, `TSPU: Russia’s Decentralized Censorship System`: <https://censoredplanet.org/papers/tspu-imc22.pdf>
6. Censored Planet, `The TLS Inside TLS Problem: How Censors Can Detect Obfuscated Proxies`, 19 марта 2025: <https://censoredplanet.org/fingerprint-encapsulated-tls>
7. Censored Planet, `The Timing Fingerprint: How Your Encrypted Tunnel Can Be Detected Regardless of Obfuscation`, NDSS 2025 summary: <https://censoredplanet.org/fingerprint-rtt>
8. Cloudflare, `Russian Internet users are unable to access the open Internet`, 26 июня 2025: <https://blog.cloudflare.com/russian-internet-users-are-unable-to-access-the-open-internet/>
9. Access Now, `Open letter to Apple: Stop censoring Runet`, 2 сентября 2024: <https://www.accessnow.org/press-release/open-letter-apple-stop-censoring-runet-vpn/>
10. RKS Global / VPN Guild, `Report on human rights implications of VPN censorship in Russia`, 10 февраля 2025: <https://rks.global/en/research/vpn-and-human-rights>
11. Associated Press, `Russian parliament approves a bill punishing online searches for information deemed 'extremist'`, 25 июля 2025: <https://apnews.com/article/russia-putin-internet-censorship-extremist-fab2254716ddd3cd1b765d748e2d176f>
12. Associated Press, `Moscow businesses struggle as Russia restricts cellphone internet services`, 13 марта 2026: <https://apnews.com/article/russia-internet-outage-cellphone-app-disruptions-1792cfb177c26682efdb8046e0f9b063>

## 11. Ограничения документа

- Это не руководство по обходу блокировок и не набор эксплуатационных конфигураций.
- Некоторые утверждения по текущей доступности конкретных протоколов, включая AmneziaWG, по определению time-sensitive и могут меняться от недели к неделе.
- Документ опирается только на открытые источники и публичные исследования; локальные различия по ISP и региону могут быть существенными.
