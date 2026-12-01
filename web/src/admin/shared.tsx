import { useEffect, useRef, useState } from 'react';
import { api as rawApi, ApiError } from '../lib/api';

/*
 * Общие механизмы админки: централизованная обработка ошибок, step-up (повторный TOTP для критичных действий),
 * подписи статусов и действий. Интерфейс сотрудников — на русском (KZ — открытое решение, docs/PRODUCT_SCOPE.md).
 */
type StepUpWaiter = (ok: boolean) => void;
let stepUpOpen: ((w: StepUpWaiter) => void) | null = null;
let onExpired: (() => void) | null = null;
export const setExpiredHandler = (fn: () => void) => { onExpired = fn; };

function requestStepUp(): Promise<boolean> {
  return new Promise((resolve) => (stepUpOpen ? stepUpOpen(resolve) : resolve(false)));
}

export async function api<T = any>(path: string, opts?: Parameters<typeof rawApi>[1]): Promise<T> {
  const p = path.startsWith('/api/') ? path : `/api/v1/staff${path}`;
  try {
    return await rawApi<T>(p, opts);
  } catch (e) {
    const ae = e as ApiError;
    if (ae.status === 401 && onExpired) onExpired();
    if (ae.status === 403 && ae.code === 'step_up_required' && (await requestStepUp())) return rawApi<T>(p, opts);
    throw e;
  }
}

export const ERR: Record<string, string> = {
  forbidden: 'Недостаточно прав для этого действия.',
  not_found: 'Не найдено или нет доступа.',
  four_eyes: 'Свой запрос одобрить нельзя: нужен другой сотрудник.',
  step_up_required: 'Нужно подтвердить действие кодом 2FA.',
  transition_not_allowed: 'Такой переход статуса не разрешён для вашей роли.',
  transfer_requires_record: '«Передано» ставится только записью факта передачи после одобрения.',
  reason_required: 'Выберите причину.',
  message_required: 'Для этого статуса нужно сообщение заявителю.',
  wrong_status: 'Действие недоступно в текущем статусе дела.',
  manifest_mismatch: 'Список файлов в пакете не совпадает с делом.',
  transfer_in_progress: 'По делу уже есть незавершённая передача.',
  not_approved: 'Передача ещё не одобрена вторым сотрудником.',
  approval_required: 'Доступ к контакту не одобрен или истёк.',
  already_requested: 'Запрос уже отправлен.',
  legal_hold: 'Дело под legal hold — удаление заблокировано.',
  assignee_invalid: 'Назначить можно только активного модератора или юриста с 2FA.',
  date_in_future: 'Дата передачи не может быть в будущем.',
  no_contact: 'В деле нет контакта (анонимный режим).',
  conflict: 'Дело изменили параллельно. Обновите карточку.',
  network: 'Нет связи с сервером.',
  server: 'Сервер временно недоступен.',
  invalid: 'Проверьте заполнение полей.',
};
export const errMsg = (e: unknown) => ERR[(e as ApiError).code] ?? 'Не удалось выполнить действие.';

export const LABELS = {
  roles: { admin: 'Администратор', moderator: 'Модератор', lawyer: 'Юрист', auditor: 'Аудитор' } as Record<string, string>,
  statuses: {
    received: 'Получено', initial_review: 'Первичная проверка', need_info: 'Нужны уточнения', evidence_review: 'Проверка материалов',
    transfer_prep: 'Готовится передача', transferred: 'Передано', result: 'Есть ответ', closed: 'Закрыто', rejected: 'Отклонено',
  } as Record<string, string>,
  priorities: { urgent: 'Срочный', high: 'Высокий', normal: 'Обычный', low: 'Низкий' } as Record<string, string>,
  tags: { urgent: 'Срочно', evidence: 'Есть доказательства', duplicate: 'Повтор', spam: 'Спам' } as Record<string, string>,
  anonymity: { anonymous: 'Анонимно', confidential: 'Конфиденциально', open: 'Открыто' } as Record<string, string>,
  categories: { bribe: 'Взятка', extortion: 'Вымогательство', abuse: 'Злоупотребление полномочиями', conflict: 'Конфликт интересов', misuse_funds: 'Нецелевое расходование', procurement: 'Госзакупки', other: 'Другое' } as Record<string, string>,
  holds: { authority_request: 'Запрос уполномоченного органа', pending_transfer: 'Идёт передача', litigation: 'Судебное разбирательство', other: 'Другое основание' } as Record<string, string>,
  vault: { clarify_with_reporter: 'Уточнить сведения у заявителя', protection_measures: 'Меры защиты заявителя', authority_request: 'Запрос уполномоченного органа' } as Record<string, string>,
  refuse: { legal_hold: 'Законное удержание', transferred_legal_basis: 'Материалы переданы, есть основание хранить', other: 'Иное основание' } as Record<string, string>,
  approvals: { transfer: 'Передача пакета', vault_access: 'Доступ к контакту', deletion: 'Удаление' } as Record<string, string>,
  approvalState: { pending: 'Ожидает', approved: 'Одобрено', rejected: 'Отклонено', expired: 'Истекло' } as Record<string, string>,
  actions: {
    'staff.setup': 'Первичная настройка', 'staff.login': 'Вход', 'staff.logout': 'Выход', 'staff.login_failed': 'Неверный пароль',
    'staff.totp_failed': 'Неверный код 2FA', 'staff.stepup': 'Подтверждение 2FA (step-up)', 'staff.stepup_failed': 'Неудачный step-up',
    'staff.invited': 'Приглашён сотрудник', 'staff.invite_accepted': 'Приглашение принято', 'staff.updated': 'Изменён сотрудник',
    'keys.created': 'Созданы ключи', 'keys.passphrase_changed': 'Сменён пароль ключа',
    'case.opened': 'Открыто дело', 'case.status_changed': 'Изменён статус', 'case.message_sent': 'Сообщение заявителю', 'case.note_added': 'Внутренняя заметка',
    'case.meta_changed': 'Метки / приоритет', 'case.assigned': 'Назначение', 'evidence.accessed': 'Доступ к файлу',
    'transfer.prepared': 'Подготовлен пакет', 'transfer.package_viewed': 'Просмотр пакета', 'transfer.sent': 'Зафиксирована передача', 'transfer.cancelled': 'Передача отменена',
    'approval.approved': 'Одобрено', 'approval.rejected': 'Отклонено', 'vault.access_requested': 'Запрос доступа к контакту', 'vault.contact_read': 'Прочитан контакт',
    'hold.set': 'Legal hold установлен', 'hold.released': 'Legal hold снят', 'deletion.refused': 'Отказ в удалении', 'deletion.completed': 'Удаление исполнено',
    'retention.deleted': 'Удаление по сроку', 'template.created': 'Шаблон создан', 'template.deleted': 'Шаблон удалён', 'reference.changed': 'Изменён справочник', 'audit.viewed': 'Просмотр журнала',
  } as Record<string, string>,
};
export const fmt = (d: string | null | undefined) => (d ? new Date(d).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');

/** Модальное окно step-up: повторный ввод TOTP, без которого сервер не выполнит критичное действие */
export function StepUpModal() {
  const [waiter, setWaiter] = useState<StepUpWaiter | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { stepUpOpen = (w) => { setWaiter(() => w); setCode(''); setErr(''); }; return () => { stepUpOpen = null; }; }, []);
  useEffect(() => { if (waiter) input.current?.focus(); }, [waiter]);
  if (!waiter) return null;
  const close = (ok: boolean) => { waiter(ok); setWaiter(null); };
  return (
    <div className="modal-bg" role="presentation" onKeyDown={(e) => { if (e.key === 'Escape') close(false); }}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="su-h" onSubmit={async (e) => {
        e.preventDefault();
        try { await rawApi('/api/v1/staff/stepup', { body: { token: code } }); close(true); }
        catch { setErr('Код не подошёл. Введите новый код из приложения.'); }
      }}>
        <h2 id="su-h">Подтвердите действие</h2>
        <p className="muted">Это критичное действие. Введите текущий код из приложения-аутентификатора — подтверждение действует 5 минут.</p>
        <label className="field"><span className="lbl">Код 2FA</span>
          <input ref={input} type="text" inputMode="numeric" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoComplete="one-time-code" required /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row-actions"><button type="button" className="btn ghost" onClick={() => close(false)}>Отмена</button><button className="btn">Подтвердить</button></div>
      </form>
    </div>
  );
}
