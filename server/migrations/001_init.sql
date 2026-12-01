-- NAMYS — начальная схема.
-- Принцип: в базе нет данных, по которым можно выйти на заявителя.
-- Нет столбцов для IP, user-agent, Telegram ID в связке с обращением, геолокации.
-- Тексты обращений и переписки хранятся только в зашифрованном виде (sealed box, X25519).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Служебные секреты приложения (генерируются при первом запуске, если не заданы в env)
CREATE TABLE app_secrets (
  name        text PRIMARY KEY,
  value       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Ключи организации. Приватный ключ хранится ТОЛЬКО зашифрованным паролем,
-- который знают сотрудники; расшифровка происходит в браузере.
-- purpose: 'reports' — тексты, чат, файлы; 'contacts' — контакты конфиденциального режима (роль «юрист»)
CREATE TABLE org_keys (
  purpose         text PRIMARY KEY CHECK (purpose IN ('reports','contacts')),
  public_key      text NOT NULL,          -- base64
  enc_private_key text NOT NULL,          -- base64 secretbox(privkey)
  kdf_salt        text NOT NULL,          -- base64
  kdf_nonce       text NOT NULL,          -- base64
  kdf_ops         integer NOT NULL,
  kdf_mem         integer NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL UNIQUE,
  display_name   text NOT NULL,
  role           text NOT NULL CHECK (role IN ('admin','moderator','lawyer')),
  password_hash  text,
  totp_secret    text,                    -- зашифровано APP_SECRET (AES-256-GCM)
  totp_enabled   boolean NOT NULL DEFAULT false,
  invite_hash    text,                    -- sha256 одноразового приглашения
  invite_expires timestamptz,
  is_active      boolean NOT NULL DEFAULT true,
  failed_logins  integer NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_sessions (
  token_hash   text PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  stage        text NOT NULL CHECK (stage IN ('password','full')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE,    -- NMS-XXXX-XXXX-XXXX (без фразы бесполезен)
  auth_hash       text NOT NULL,           -- Argon2id(authSecret), authSecret выводится из фразы на устройстве
  reporter_pk     text NOT NULL,           -- публичный ключ заявителя (ответы шифруются им)
  -- открытые метаданные для фильтров и статистики (без персональных данных)
  category        text NOT NULL,
  sphere          text NOT NULL,
  region          text NOT NULL,
  event_period    text,
  anonymity       text NOT NULL CHECK (anonymity IN ('anonymous','confidential','open')),
  lang            text NOT NULL DEFAULT 'ru',
  -- зашифрованное тело: организация, описание, причастные лица, ссылки
  body_ct         text NOT NULL,           -- base64 sealed box для ключа 'reports'
  status          text NOT NULL DEFAULT 'received'
                   CHECK (status IN ('received','in_review','need_info','transferred','resolved','closed','rejected')),
  tags            text[] NOT NULL DEFAULT '{}',
  assignee_id     uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  transfer_agency text,
  transfer_ref    text,
  transfer_date   date,
  -- время округляется до часа, чтобы нельзя было сопоставить с логами провайдера
  created_at      timestamptz NOT NULL DEFAULT date_trunc('hour', now()),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  first_response_at timestamptz,
  closed_at       timestamptz
);
CREATE INDEX reports_status_idx ON reports(status);
CREATE INDEX reports_region_idx ON reports(region);
CREATE INDEX reports_category_idx ON reports(category);

-- Контакты конфиденциального/открытого режима — отдельная таблица, отдельный ключ
CREATE TABLE report_contacts (
  report_id   uuid PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  contact_ct  text NOT NULL                 -- sealed box для ключа 'contacts'
);

-- Переписка и комментарии к статусам. Каждое сообщение зашифровано дважды:
-- для организации и для заявителя, чтобы обе стороны видели всю историю.
CREATE TABLE report_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  author      text NOT NULL CHECK (author IN ('reporter','staff','system')),
  kind        text NOT NULL DEFAULT 'message' CHECK (kind IN ('message','status')),
  status      text,
  ct_org      text NOT NULL,
  ct_reporter text NOT NULL,
  staff_id    uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_messages_report_idx ON report_messages(report_id, created_at);

-- Внутренние заметки (заявитель не видит), шифруются ключом организации
CREATE TABLE report_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id  uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  staff_id   uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  ct_org     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Файлы: очищены от метаданных, проверены, зашифрованы AES-256-GCM.
-- Ключ файла запечатан публичным ключом организации — сервер не может прочитать файл после записи.
CREATE TABLE report_files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id    uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  message_id   uuid REFERENCES report_messages(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('image','video','audio','document')),
  mime         text NOT NULL,
  size_bytes   integer NOT NULL,
  key_sealed   text NOT NULL,              -- base64 sealed(aesKey) для ключа 'reports'
  iv           text NOT NULL,              -- base64
  name_ct      text NOT NULL,              -- зашифрованное имя файла
  scan_status  text NOT NULL DEFAULT 'skipped' CHECK (scan_status IN ('clean','skipped')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE file_blobs (
  file_id  uuid PRIMARY KEY REFERENCES report_files(id) ON DELETE CASCADE,
  data     bytea NOT NULL
);

-- Подписки на уведомления в Telegram (только если заявитель сам включил).
-- chat_id зашифрован; запись удаляется при отписке, закрытии или удалении обращения.
CREATE TABLE tg_subscriptions (
  report_id   uuid PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  chat_ct     text NOT NULL
);

CREATE TABLE reply_templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text NOT NULL,
  body_ru    text NOT NULL,
  body_kk    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Неизменяемый журнал действий сотрудников с хеш-цепочкой
CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  staff_id   uuid,
  staff_name text,
  action     text NOT NULL,
  report_id  uuid,
  details    jsonb NOT NULL DEFAULT '{}',
  prev_hash  text NOT NULL,
  hash       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

INSERT INTO reply_templates (title, body_ru, body_kk) VALUES
 ('Получено', 'Здравствуйте. Мы получили ваше обращение и начали проверку. Ответим в течение 3 рабочих дней.',
              'Сәлеметсіз бе. Өтінішіңізді алдық және тексеруді бастадық. 3 жұмыс күні ішінде жауап береміз.'),
 ('Нужны уточнения', 'Чтобы передать обращение дальше, нам нужно больше деталей: когда это произошло, сколько денег требовали и есть ли подтверждения (фото, переписка, аудио).',
              'Өтінішті әрі қарай жіберу үшін толығырақ мәлімет керек: бұл қашан болды, қанша ақша талап етілді және дәлел бар ма (фото, хат алмасу, аудио).'),
 ('Передано', 'Ваше обращение подготовлено и передано в уполномоченный орган. Мы сообщим, когда придёт ответ.',
              'Өтінішіңіз дайындалып, уәкілетті органға жіберілді. Жауап келгенде хабарлаймыз.');
