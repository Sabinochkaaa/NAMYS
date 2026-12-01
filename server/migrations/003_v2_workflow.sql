-- NAMYS ТЗ v2.0: рабочий процесс из 9 статусов, роли с аудитором, step-up,
-- передача с подтверждением вторым сотрудником, хранилище контактов с одобрением доступа,
-- согласия, запросы удаления, legal hold, справочники с версиями, провенанс файлов.

-- ---------- статусы ----------
ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_status_check;
UPDATE reports SET status = 'initial_review' WHERE status = 'in_review';
UPDATE reports SET status = 'result' WHERE status = 'resolved';
UPDATE report_messages SET status = 'initial_review' WHERE status = 'in_review';
UPDATE report_messages SET status = 'result' WHERE status = 'resolved';
ALTER TABLE reports ADD CONSTRAINT reports_status_check CHECK (status IN (
  'received','initial_review','need_info','evidence_review','transfer_prep','transferred','result','closed','rejected'));

ALTER TABLE reports
  ADD COLUMN priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  ADD COLUMN sla_due_at timestamptz,
  ADD COLUMN close_reason text,
  ADD COLUMN consent_version text;
UPDATE reports SET sla_due_at = created_at + interval '5 days' WHERE sla_due_at IS NULL;

-- старые поля «передано» заменяются transfer_records
ALTER TABLE reports DROP COLUMN IF EXISTS transfer_agency, DROP COLUMN IF EXISTS transfer_ref, DROP COLUMN IF EXISTS transfer_date;

-- Структурированная история статусов (комментарий для заявителя — зашифрованное сообщение kind='status')
CREATE TABLE status_events (
  id               bigserial PRIMARY KEY,
  report_id        uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  from_status      text,
  to_status        text NOT NULL,
  reason_code      text,
  staff_id         uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  actor_role       text,
  workflow_version integer NOT NULL DEFAULT 2,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX status_events_report_idx ON status_events(report_id, id);
INSERT INTO status_events(report_id, from_status, to_status, actor_role, created_at)
  SELECT id, NULL, 'received', 'system', created_at FROM reports;

-- Прочтение сообщений (без раскрытия активности в других делах)
ALTER TABLE report_messages
  ADD COLUMN read_at timestamptz,
  ADD COLUMN visible_to_reporter boolean NOT NULL DEFAULT true;

-- ---------- сотрудники ----------
ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_role_check;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_check CHECK (role IN ('admin','moderator','lawyer','auditor'));
ALTER TABLE staff_sessions ADD COLUMN stepup_at timestamptz;

-- ---------- файлы: провенанс ----------
ALTER TABLE report_files DROP CONSTRAINT IF EXISTS report_files_scan_status_check;
ALTER TABLE report_files ADD CONSTRAINT report_files_scan_status_check CHECK (scan_status IN ('clean','skipped'));
ALTER TABLE report_files
  ADD COLUMN sha256_original text,
  ADD COLUMN sha256_clean text,
  ADD COLUMN processing jsonb NOT NULL DEFAULT '{}';

-- ---------- согласования (принцип двух лиц) ----------
CREATE TABLE approvals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('transfer','vault_access','deletion')),
  report_id    uuid REFERENCES reports(id) ON DELETE CASCADE,
  object_id    uuid,
  reason_code  text NOT NULL,
  requested_by uuid NOT NULL REFERENCES staff_users(id),
  state        text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','expired')),
  decided_by   uuid REFERENCES staff_users(id),
  decided_at   timestamptz,
  valid_until  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);
CREATE INDEX approvals_pending_idx ON approvals(state, kind);

-- ---------- передача ----------
CREATE TABLE transfer_records (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id           uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  recipient           text NOT NULL,
  channel             text NOT NULL CHECK (channel IN ('official_letter','eotinish','in_person','email','other')),
  package_sha256      text NOT NULL,
  manifest            jsonb NOT NULL,
  leak_check          boolean NOT NULL,
  state               text NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared','approved','rejected','sent','cancelled')),
  prepared_by         uuid NOT NULL REFERENCES staff_users(id),
  approval_id         uuid REFERENCES approvals(id),
  sent_on             date,
  outgoing_ref        text,
  recorded_by         uuid REFERENCES staff_users(id),
  recorded_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transfer_records_report_idx ON transfer_records(report_id);

-- ---------- согласия ----------
CREATE TABLE consent_records (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id       uuid REFERENCES reports(id) ON DELETE CASCADE,
  mode            text NOT NULL CHECK (mode IN ('anonymous','confidential','open')),
  consent_version text NOT NULL,
  purpose         text NOT NULL,
  action          text NOT NULL CHECK (action IN ('granted','upgraded','notifications_on','notifications_off')),
  created_at      timestamptz NOT NULL DEFAULT date_trunc('hour', now())
);

-- ---------- удаление и удержание ----------
CREATE TABLE legal_holds (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   uuid NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
  reason_code text NOT NULL CHECK (reason_code IN ('authority_request','pending_transfer','litigation','other')),
  set_by      uuid NOT NULL REFERENCES staff_users(id),
  released_by uuid REFERENCES staff_users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);
CREATE INDEX legal_holds_active_idx ON legal_holds(report_id) WHERE released_at IS NULL;

CREATE TABLE deletion_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id    uuid REFERENCES reports(id) ON DELETE SET NULL,
  report_code  text,                 -- сохраняется после удаления дела, чтобы заявитель видел итог
  source       text NOT NULL CHECK (source IN ('reporter','staff','retention')),
  state        text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','completed','refused')),
  refuse_code  text,
  decided_by   uuid REFERENCES staff_users(id),
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT date_trunc('hour', now())
);

-- ---------- справочники с версиями ----------
CREATE TABLE reference_items (
  kind       text NOT NULL CHECK (kind IN ('category','sphere','region','reject_reason','close_reason','channel')),
  key        text NOT NULL,
  label_ru   text NOT NULL,
  label_kk   text NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  sort       integer NOT NULL DEFAULT 0,
  version    integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, key)
);

INSERT INTO reference_items(kind, key, label_ru, label_kk, sort) VALUES
 ('category','bribe','Взятка','Пара',1),
 ('category','extortion','Вымогательство','Қорқытып алу',2),
 ('category','abuse','Злоупотребление полномочиями','Өкілеттікті теріс пайдалану',3),
 ('category','conflict','Конфликт интересов','Мүдделер қақтығысы',4),
 ('category','misuse_funds','Нецелевое расходование средств','Қаражатты мақсатсыз жұмсау',5),
 ('category','procurement','Нарушения госзакупок','Мемлекеттік сатып алудағы бұзушылықтар',6),
 ('category','other','Другое','Басқа',7),
 ('sphere','education','Образование','Білім беру',1),
 ('sphere','health','Здравоохранение','Денсаулық сақтау',2),
 ('sphere','police','Полиция и правоохранительные органы','Полиция және құқық қорғау органдары',3),
 ('sphere','akimat','Акимат, местное управление','Әкімдік, жергілікті басқару',4),
 ('sphere','court','Суды','Соттар',5),
 ('sphere','housing','ЖКХ и земля','ТКШ және жер',6),
 ('sphere','business','Проверки бизнеса, разрешения','Бизнесті тексеру, рұқсаттар',7),
 ('sphere','other','Другое','Басқа',8),
 ('reject_reason','insufficient','Недостаточно данных для проверки','Тексеру үшін деректер жеткіліксіз',1),
 ('reject_reason','out_of_mandate','Не относится к теме платформы','Платформа тақырыбына жатпайды',2),
 ('reject_reason','spam','Спам или бессмысленное сообщение','Спам немесе мағынасыз хабар',3),
 ('reject_reason','duplicate','Дубликат другого обращения','Басқа өтініштің көшірмесі',4),
 ('close_reason','no_reply','Заявитель не ответил на вопросы','Өтініш беруші сұрақтарға жауап бермеді',1),
 ('close_reason','completed','Обработка NAMYS завершена','NAMYS өңдеуі аяқталды',2),
 ('close_reason','withdrawn','Заявитель отозвал обращение','Өтініш беруші өтінішін қайтарып алды',3),
 ('channel','official_letter','Официальное письмо','Ресми хат',1),
 ('channel','eotinish','eOtinish (от имени организации)','eOtinish (ұйым атынан)',2),
 ('channel','in_person','Лично под отметку о приёме','Қабылдау белгісімен жеке',3),
 ('channel','email','Электронная почта ведомства','Ведомствоның электрондық поштасы',4),
 ('channel','other','Другой задокументированный канал','Басқа құжатталған арна',5);

-- регионы — те же ключи, что в коде; «не знаю» добавлено по ТЗ 4.2
INSERT INTO reference_items(kind, key, label_ru, label_kk, sort) VALUES
 ('region','astana','г. Астана','Астана қ.',1), ('region','almaty_city','г. Алматы','Алматы қ.',2),
 ('region','shymkent','г. Шымкент','Шымкент қ.',3), ('region','abai','Абайская область','Абай облысы',4),
 ('region','akmola','Акмолинская область','Ақмола облысы',5), ('region','aktobe','Актюбинская область','Ақтөбе облысы',6),
 ('region','almaty_region','Алматинская область','Алматы облысы',7), ('region','atyrau','Атырауская область','Атырау облысы',8),
 ('region','east_kz','Восточно-Казахстанская область','Шығыс Қазақстан облысы',9), ('region','zhambyl','Жамбылская область','Жамбыл облысы',10),
 ('region','zhetisu','Область Жетісу','Жетісу облысы',11), ('region','west_kz','Западно-Казахстанская область','Батыс Қазақстан облысы',12),
 ('region','karaganda','Карагандинская область','Қарағанды облысы',13), ('region','kostanay','Костанайская область','Қостанай облысы',14),
 ('region','kyzylorda','Кызылординская область','Қызылорда облысы',15), ('region','mangystau','Мангистауская область','Маңғыстау облысы',16),
 ('region','pavlodar','Павлодарская область','Павлодар облысы',17), ('region','north_kz','Северо-Казахстанская область','Солтүстік Қазақстан облысы',18),
 ('region','turkestan','Туркестанская область','Түркістан облысы',19), ('region','ulytau','Область Ұлытау','Ұлытау облысы',20),
 ('region','unknown','Не знаю / не уверен','Білмеймін / сенімді емеспін',21);

UPDATE reply_templates SET body_ru = 'Здравствуйте. Мы получили сообщение и начали первичную проверку. Наша внутренняя цель — первая реакция в течение 3 рабочих дней.',
                           body_kk = 'Сәлеметсіз бе. Хабарламаны алдық және алғашқы тексеруді бастадық. Біздің ішкі мақсатымыз — 3 жұмыс күні ішінде алғашқы жауап.'
  WHERE title = 'Получено';
UPDATE reply_templates SET body_ru = 'Материалы прошли проверку и переданы адресату. Дата и канал передачи зафиксированы. Мы сообщим, если поступит подтверждённый ответ.',
                           body_kk = 'Материалдар тексерістен өтіп, адресатқа жіберілді. Жіберу күні мен арнасы тіркелді. Расталған жауап келсе, хабарлаймыз.'
  WHERE title = 'Передано';

-- зашифрованный PDF-пакет передачи (ключ запечатан ключом организации 'reports')
ALTER TABLE transfer_records
  ADD COLUMN package_key_sealed text,
  ADD COLUMN package_iv text;
CREATE TABLE transfer_packages (
  transfer_id uuid PRIMARY KEY REFERENCES transfer_records(id) ON DELETE CASCADE,
  data        bytea NOT NULL
);
