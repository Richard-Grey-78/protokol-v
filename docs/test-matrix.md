# Test Matrix

Дата: 15 марта 2026

## Назначение

Этот документ задаёт матрицу лабораторных и локальных сценариев для текущего проекта.

## 1. Session lifecycle

| Сценарий | Ожидаемый результат |
| --- | --- |
| Start + safe DNS + connected tunnel | `ACTIVE` |
| Start + safe DNS + disconnected tunnel | `DEGRADED` |
| Start + policy violation | `BLOCKED_UNSAFE` |
| Stop after active/degraded session | `STOPPED` |
| Network change + safe revalidation | `ACTIVE` или `DEGRADED` |
| Network change + unsafe DNS / violation | `BLOCKED_UNSAFE` |

## 2. DNS policy

| Сценарий | Ожидаемый результат |
| --- | --- |
| Только trusted resolvers | `SAFE` |
| Trusted + ignored resolvers | `SAFE` или `DEGRADED` в зависимости от остатка после фильтрации |
| Untrusted resolvers в активном наборе | `DEGRADED` + `LEAK_SUSPECTED` или `POLICY_VIOLATION` |
| Отсутствие resolvers | `UNSAFE` |
| Loopback-only resolvers при allowLoopback=true | `SAFE` |
| Loopback-only resolvers при allowLoopback=false | `DEGRADED` |

## 3. Route checks

| Сценарий | Ожидаемый результат |
| --- | --- |
| Есть IPv4 default route и IPv4 profile | `LEAK_NONE` |
| Нет IPv4 default route при IPv4 profile | `POLICY_VIOLATION` |
| Есть IPv6 resolvers, но нет IPv6 default route | `LEAK_SUSPECTED` |
| Resolver interfaces не совпадают с route interfaces | `LEAK_SUSPECTED` |

## 4. Controller behavior

| Сценарий | Ожидаемый результат |
| --- | --- |
| `LEAK_SUSPECTED` до connect | `DEGRADED` |
| `POLICY_VIOLATION` до connect | `BLOCKED_UNSAFE` |
| `LEAK_SUSPECTED` после connect | `DEGRADED` |
| `POLICY_VIOLATION` после connect | rollback + `BLOCKED_UNSAFE` |

## 5. Lab-only artifacts

| Сценарий | Ожидаемый результат |
| --- | --- |
| Demo run completes | создаётся локальный JSON report |
| Telemetry export | события сохраняются в локальный файл |
| Network diagnostics snapshot | JSON содержит resolvers, routes и policy-derived classification |

## 6. Непокрытые пока сценарии

- runtime reload `network-policy.json`;
- cross-platform behavior вне Windows;
- real transport lifecycle;
- bootstrap bundle validation;
- external lab packet capture integration.
