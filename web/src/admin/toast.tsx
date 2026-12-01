import { useEffect, useState } from 'react';

type Toast = { id: number; text: string; err?: boolean };
let listeners: ((t: Toast) => void)[] = [];
let seq = 0;

/** Короткое подтверждение действия: «Статус сохранён», «Ответ отправлен» */
export function toast(text: string, err = false) {
  const t = { id: ++seq, text, err };
  listeners.forEach((l) => l(t));
}

export function Toasts() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const l = (t: Toast) => {
      setItems((x) => [...x, t]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), 3200);
    };
    listeners.push(l);
    return () => { listeners = listeners.filter((x) => x !== l); };
  }, []);
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {items.map((t) => <div key={t.id} className={`toast ${t.err ? 'err' : ''}`}>{t.text}</div>)}
    </div>
  );
}

export function Skeleton({ rows = 6 }: { rows?: number }) {
  return <div className="skeleton" aria-label="Загрузка">{Array.from({ length: rows }, (_, i) => <span key={i} style={{ animationDelay: `${i * 80}ms` }} />)}</div>;
}
