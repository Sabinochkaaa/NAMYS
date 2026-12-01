import { Component, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import Relief from './Relief';

/* Локальная граница ошибок: сбой игры не ломает остальной сайт. */
class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { /* без отправки телеметрии */ }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export default function ReliefBoundary() {
  const { t } = useI18n();
  return (
    <Boundary fallback={<div className="wrap" style={{ padding: '48px 0' }}><p className="notice warn">{t.relief.noGl}</p></div>}>
      <Relief />
    </Boundary>
  );
}
