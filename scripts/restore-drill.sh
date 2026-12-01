#!/usr/bin/env bash
# Учение по восстановлению (ТЗ v2.0, п. 16.1, AC-15): восстановить бэкап в изолированную пустую БД,
# проверить целостность файла, миграции, число записей, цепочку журнала и отсутствие IP в данных.
#   BACKUP_FILE=... BACKUP_IDENTITY=key.txt RESTORE_DATABASE_URL=postgres://.../namys_restore ./scripts/restore-drill.sh
set -euo pipefail
: "${BACKUP_FILE:?}" "${BACKUP_IDENTITY:?приватный ключ age}" "${RESTORE_DATABASE_URL:?пустая изолированная база}"
sha256sum -c "$BACKUP_FILE.sha256"
psql "$RESTORE_DATABASE_URL" -qc 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;' >/dev/null
age -d -i "$BACKUP_IDENTITY" "$BACKUP_FILE" | pg_restore --no-owner --no-privileges -d "$RESTORE_DATABASE_URL"
q() { psql "$RESTORE_DATABASE_URL" -tAc "$1"; }
echo "миграции:      $(q "SELECT string_agg(name, ', ' ORDER BY name) FROM schema_migrations")"
echo "обращений:     $(q 'SELECT count(*) FROM reports')"
echo "файлов:        $(q 'SELECT count(*) FROM report_files') (блобов: $(q 'SELECT count(*) FROM file_blobs'))"
echo "журнал:        $(q 'SELECT count(*) FROM audit_log') записей"
# цепочка журнала: каждая запись ссылается на хеш предыдущей
broken=$(q "SELECT count(*) FROM (SELECT hash, prev_hash, lag(hash) OVER (ORDER BY id) AS prev FROM audit_log) x WHERE prev IS NOT NULL AND prev_hash <> prev")
echo "разрывов цепочки журнала: $broken"
# в данных не должно быть IPv4-адресов (кроме служебных нулевых)
ips=$(pg_dump --data-only "$RESTORE_DATABASE_URL" | grep -Eo '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b' | grep -Ev '^(0\.0\.0\.0|127\.0\.0\.1)$' | sort -u | head -5 || true)
echo "IPv4 в данных: ${ips:-нет}"
[ "$broken" = "0" ] && [ -z "$ips" ] && echo "RESTORE DRILL: OK" || { echo "RESTORE DRILL: FAIL"; exit 1; }
