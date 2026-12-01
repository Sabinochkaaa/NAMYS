import { Component, type ReactNode } from 'react';

/** Если что-то сломалось в интерфейсе — понятный выход вместо белого экрана. Ничего не отправляется наружу. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    const kk = document.documentElement.lang === 'kk';
    return (
      <div className="wrap page doc">
        <h1>{kk ? 'Бет жүктелмеді' : 'Страница не загрузилась'}</h1>
        <p>{kk ? 'Бетті жаңартыңыз. Қате қайталанса, кейінірек көріңіз. Шұғыл жағдайда: 112, 102, 1424.' : 'Обновите страницу. Если ошибка повторяется, попробуйте позже. В срочной ситуации: 112, 102, 1424.'}</p>
        <p><a href="/">{kk ? 'Басты бетке' : 'На главную'}</a></p>
      </div>
    );
  }
}
