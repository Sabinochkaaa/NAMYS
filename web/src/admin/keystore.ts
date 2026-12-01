import type { UnlockedKey } from '../lib/crypto';

/** Расшифрованные ключи организации живут только в памяти вкладки и стираются при выходе / простое. */
export const keystore: { reports: UnlockedKey | null; contacts: UnlockedKey | null } = { reports: null, contacts: null };

export function wipeKeys() {
  for (const k of ['reports', 'contacts'] as const) {
    keystore[k]?.privateKey.fill(0);
    keystore[k] = null;
  }
}

export const LABELS = {
  roles: { admin: 'Администратор', moderator: 'Модератор', lawyer: 'Юрист' } as Record<string, string>,
  tags: { urgent: 'Срочно', evidence: 'Есть доказательства', duplicate: 'Повтор', spam: 'Спам' } as Record<string, string>,
  anonymity: { anonymous: 'Анонимно', confidential: 'Конфиденциально', open: 'Открыто' } as Record<string, string>,
  actions: {
    'staff.setup': 'Первичная настройка', 'staff.login': 'Вход', 'staff.logout': 'Выход', 'staff.login_failed': 'Неверный пароль',
    'staff.totp_failed': 'Неверный код 2FA', 'staff.invited': 'Приглашён сотрудник', 'staff.invite_accepted': 'Приглашение принято',
    'staff.updated': 'Изменён сотрудник', 'keys.created': 'Создан ключ', 'keys.passphrase_changed': 'Сменён пароль ключа', 'report.opened': 'Открыл обращение',
    'report.contacts_viewed': 'Просмотрел контакты', 'report.status_changed': 'Изменил статус', 'report.message_sent': 'Написал заявителю',
    'report.note_added': 'Добавил заметку', 'report.tags_changed': 'Изменил метки', 'report.assigned': 'Назначил ответственного',
    'report.transferred': 'Отметил передачу', 'report.package_prepared': 'Подготовил пакет', 'report.deleted': 'Удалил обращение',
    'file.viewed': 'Открыл файл', 'template.created': 'Создал шаблон', 'template.deleted': 'Удалил шаблон', 'retention.deleted': 'Удаление по сроку',
  } as Record<string, string>,
};
