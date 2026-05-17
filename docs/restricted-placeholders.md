# Restricted Placeholders

Дата: 15 марта 2026

## Назначение

Файл фиксирует набор функций из [src/deferred/restrictedPlaceholders.ts](../src/deferred/restrictedPlaceholders.ts), которые используются как **ограниченные эвристики и точки расширения**.

Это не production stealth-слой и не механизм обхода policy.

## Актуальный статус

Следующие функции **реализованы и используются** в текущем коде:

- `adaptTransportProfileForObservedNetwork()`
- `modifyHandshakeSignatureForStealth()`
- `tunePacketTimingMaskingProfile()`
- `tunePacketSizeMaskingProfile()`
- `selectOperationalFallbackForSpecificProvider()`
- `concealBootstrapControlPlaneBehavior()`

Дополнительно реализованы расширяющие функции:

- `shapeKeepaliveCadence()`
- `rotateObservableTransportMarkers()`
- `emulateBenignTrafficEnvelope()`

## Ограничения безопасности

- эти функции не должны получать право обходить `LeakGuard`;
- эти функции не должны переопределять fail-closed решения `PolicyEngine`;
- любые изменения должны сохранять приоритет безопасности над “маскировкой”.
