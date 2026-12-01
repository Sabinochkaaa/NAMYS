# Развёртывание и эксплуатация

## Окружения
| | development | staging / demo | production |
|---|---|---|---|
| Данные | синтетика (`seed:demo`) | только синтетика | реальные — после gate |
| `PILOT_MODE` | true | true (баннер) | false |
| `APP_ENV` | development | staging | production |
| Хостинг | локально | любой | инфраструктура в РК (ADR-0010) |
Копировать production-базу в dev/staging запрещено.

## Локальный запуск
```bash
npm ci
cp .env.example .env            # DATABASE_URL на локальный PostgreSQL 16, APP_ENV=development
npm run build
npm run seed:demo               # синтетические сотрудники, ключи, дела; печатает пароли и TOTP-секреты
npm start                       # http://localhost:8080 и http://localhost:8080/admin
```
Тесты: `TEST_DATABASE_URL=... npm test` · `E2E_DATABASE_URL=... npm run test:e2e` · `npm run test:load`.

## Docker Compose (пилот / свой сервер)
```bash
cp .env.example .env    # POSTGRES_PASSWORD, APP_SECRET, DOMAIN, ADMIN_DOMAIN, ADMIN_ALLOW
docker compose up -d --build
docker compose logs app | grep -A2 "первичная настройка"   # одноразовый токен настройки
```
Состав: `app` (read-only, tmpfs для карантина, без capabilities), `db` (PostgreSQL 16, только внутренняя сеть), `clamav`, `caddy` (TLS 1.3, без access-log, админ-домен доступен только из `ADMIN_ALLOW`).

## Railway + Supabase (текущий тестовый стенд)
Только пилот с синтетикой: провайдеры вне РК видят сетевые метаданные. Переменные: `DATABASE_URL` (Supabase session pooler), `DATABASE_SSL=true`, `PILOT_MODE=true`, `APP_ENV=staging`, `TELEGRAM_BOT_TOKEN` (по желанию). Миграции применяются при старте автоматически.

## Production-gate
Технический (проверяется кодом, иначе сервер не стартует при `PILOT_MODE=false`): `APP_SECRET` ≥ 32 символов из менеджера секретов; `CLAMAV_HOST`; `ADMIN_HOST`; `PUBLIC_URL` https.

Организационный (ТЗ п. 17.2) — подписывается до приёма реальных обращений:
- [ ] Оператор данных — юрлицо, ответственное лицо, адрес для запросов опубликованы
- [ ] Заключение юриста РК: Закон о персональных данных (ст. 12 в ред. № 326-VIII), Закон № 311-VIII (с 01.01.2027), Закон о противодействии коррупции; основание обработки сведений о третьих лицах
- [ ] БД, файлы, логи, бэкапы, KMS, DR размещены допустимо; договоры с провайдерами; DNS/мониторинг/анти-DDoS проверены
- [ ] TLS/HSTS, отключены IP access-log на всех уровнях (включая балансировщик провайдера)
- [ ] Ключи: пароли у ответственных, break-glass, проверка восстановления
- [ ] Независимый пентест и privacy-аудит: 0 Critical/High
- [ ] Публичные документы утверждены юристом; согласия — финальная версия (`CONSENT_VERSION`)
- [ ] Актуальные госканалы перепроверены (1424, eOtinish и т. д.)
- [ ] Обучение модераторов, SOP, SLA, эскалация, реагирование на инциденты
- [ ] Мониторинг без идентифицирующих данных; on-call; учение восстановления

## Резервные копии (RPO ≤ 24 ч, RTO ≤ 8 ч)
```bash
BACKUP_RECIPIENT=age1... BACKUP_DIR=/srv/backups DATABASE_URL=... ./scripts/backup.sh     # ежедневно (cron)
BACKUP_FILE=... BACKUP_IDENTITY=key.txt RESTORE_DATABASE_URL=... ./scripts/restore-drill.sh # ежемесячно
```
Приватный ключ age хранится отдельно от бэкапов. Бэкапы — в РК.

## Runbook
- **Перезапуск/обновление:** образ неизменяемый; миграции применяются при старте в транзакции; откат — предыдущий образ (миграции только добавляющие, без разрушающих изменений при старте).
- **Сотрудник ушёл:** отключить учётную запись → снять назначения → сменить пароли ключей, которые он знал.
- **Потерян TOTP:** администратор сбрасывает 2FA (step-up) → сотрудник подключает заново при следующем входе.
- **Цепочка журнала нарушена:** инцидент, см. `SECURITY.md`.
