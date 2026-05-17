# Production Baseline (Single Host)

Дата фиксации: 16 марта 2026

## Контекст

- Сервер endpoint: `147.93.41.68:7443` (`tcp-probe`)
- Клиент: Windows 10, локальная машина
- Запуск: `scripts/run_production.ps1`
- Логи прогона: `logs/production/20260315-232909`

## Результат прогона

- iterations: `200`
- success: `200`
- degraded: `0`
- blocked: `0`
- failures: `0`

Источник:

- `logs/production/20260315-232909/summary.json`

## Зафиксированный рабочий конфиг

- [bootstrap-bundle.json](../bootstrap-bundle.json)
- [network-policy.json](../network-policy.json)

Ключевые условия текущего baseline:

- `bootstrap-bundle.json` указывает на `147.93.41.68:7443`;
- в policy добавлены trusted resolvers для текущей сети;
- в policy добавлены `ignoredResolverInterfaces`:
  - `VMware Network Adapter VMnet1`
  - `VMware Network Adapter VMnet8`

## Команды воспроизведения

Полный production-run:

```powershell
npm run prod-check
```

Быстрый контрольный прогон:

```powershell
npm run prod-check:quick
```

## Критерий стабильности

Прогон считается валидным, если:

- `failures = 0`;
- `blocked = 0`;
- `success` близок к `iterations` (для текущего baseline ожидается `100%`).
