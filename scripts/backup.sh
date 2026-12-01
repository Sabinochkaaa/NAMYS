#!/usr/bin/env bash
# Зашифрованная резервная копия (ТЗ v2.0, п. 12: RPO ≤ 24 ч, бэкапы зашифрованы и хранятся в РК).
# Шифрование — age (X25519) на публичный ключ получателя; приватный ключ хранится отдельно от бэкапов.
#   DATABASE_URL=... BACKUP_RECIPIENT=age1... BACKUP_DIR=/srv/backups ./scripts/backup.sh
set -euo pipefail
: "${DATABASE_URL:?}" "${BACKUP_RECIPIENT:?публичный ключ age получателя}" "${BACKUP_DIR:?}"
umask 077
ts=$(date -u +%Y%m%dT%H%M%SZ)
out="$BACKUP_DIR/namys-$ts.dump.age"
# пароль БД и строка подключения в лог не попадают; дамп сразу шифруется в потоке
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" | age -r "$BACKUP_RECIPIENT" -o "$out"
sha256sum "$out" > "$out.sha256"
echo "$out"
