/**
 * Знак NAMYS: монограмма N из сложенной ленты — две опоры индиго и бирюзовый сгиб между ними (ТЗ v2.0, п. 11.2).
 * Концепт; проверка уникальности и товарного знака — открытый вопрос (docs/PRODUCT_SCOPE.md).
 */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="32" height="32" rx="8" fill="#211747" />
      <path d="M8 24V8h4.2v16z" fill="#F8F7F1" />
      <path d="M12.2 8h3.4l8.2 16h-3.4z" fill="#36B3AE" />
      <path d="M19.8 8H24v12.4l-4.2-8.2z" fill="#F8F7F1" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="logo-lockup">
      <Mark />
      <span className="wordmark">NAMYS</span>
    </span>
  );
}
