# Деплой: Railway (сервер) + Supabase (база данных)

Пилотная схема из ТЗ 8.1: всё в одном Docker-образе, база — обычный PostgreSQL в Supabase. Платформенные функции Supabase (Auth, Storage, Data API) не используются, поэтому переезд на свой сервер — перенос дампа.

## 1. Supabase — база данных

1. https://supabase.com/dashboard → **New project**. Название `namys`, регион — **Central EU (Frankfurt)** (ближайший к Казахстану). Пароль базы сгенерируйте и сохраните в менеджере паролей.
2. После создания: кнопка **Connect** вверху → вкладка **Session pooler** → скопируйте строку `postgresql://postgres.<id>:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres` и подставьте пароль.
   Прямое подключение (`db.<id>.supabase.co`) работает только по IPv6 — с Railway используйте именно Session pooler.
3. **Project Settings → Data API**: выключите Data API (сервер обращается к базе напрямую). Миграция `002_lockdown.sql` дополнительно включает RLS и отзывает права у `anon`/`authenticated`.
4. Таблицы создадутся сами при первом запуске сервера.

## 2. Railway — сервер

1. https://railway.com → **New Project → Deploy from GitHub repo** → `Sabinochkaaa/NAMYS`. Railway найдёт `Dockerfile` и `railway.json`.
2. **Variables** (вкладка сервиса):

   | Переменная | Значение |
   |---|---|
   | `DATABASE_URL` | строка Session pooler из Supabase |
   | `DATABASE_SSL` | `true` |
   | `PILOT_MODE` | `true` |
   | `TELEGRAM_BOT_TOKEN` | токен от @BotFather (можно добавить позже) |

   `PORT`, `PUBLIC_URL` и `APP_SECRET` задавать не нужно: порт и домен Railway подставляет сам, секрет генерируется и хранится в БД.
3. **Settings → Networking → Generate Domain** — получите адрес `namys-production.up.railway.app`. Позже сюда же подключается свой домен.
4. Дождитесь деплоя (healthcheck `/healthz`). Откройте **Deploy Logs**: там блок «NAMYS: первичная настройка» с токеном.

## 3. Первичная настройка

1. Откройте `https://<домен>/admin`, введите токен из журнала, имя, e-mail, пароль (от 12 символов).
2. Отсканируйте QR в Google Authenticator / Aegis / 2FAS, введите код.
3. Создайте два пароля ключей (от 16 символов): ключ обращений и ключ контактов. **Запишите их офлайн у двух человек** — без них обращения не расшифровать.
4. В разделе «Сотрудники» пригласите модераторов и юриста; ссылку и пароль ключа передайте лично.

## 4. Telegram-бот

1. @BotFather → `/newbot` → имя `NAMYS`, username, например `namys_kz_bot` → токен в переменную `TELEGRAM_BOT_TOKEN` на Railway.
2. После перезапуска сервер сам ставит webhook `https://<домен>/tg/webhook` и кнопку меню «NAMYS».
3. В @BotFather: `/setdescription`, `/setabouttext`, `/setuserpic` — тексты из `docs/PITCH.md`.

## 5. Переезд на свой сервер в РК (после инвесторов)

```bash
# на сервере в Казахстане (PS Cloud, QazCloud, Kazteleport и т. п.)
git clone https://github.com/Sabinochkaaa/NAMYS && cd NAMYS
cp .env.example .env    # POSTGRES_PASSWORD, DOMAIN, TELEGRAM_BOT_TOKEN
docker compose up -d
pg_dump "$SUPABASE_URL" --no-owner --no-acl | docker compose exec -T db psql -U namys namys
```

Чек-лист (ТЗ 8.1): сервер в РК → TLS 1.3 и HSTS → журнал доступа Caddy выключен → перенос БД → смена DNS → проверка, что IP нет в журналах → `PILOT_MODE=false`.

## Переменные окружения

См. `.env.example`.
