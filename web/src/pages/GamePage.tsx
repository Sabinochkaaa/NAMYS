import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { useI18n } from '../i18n';
import './GamePage.css';

export default function GamePage() {
  const { t } = useI18n();
  return (
    <div className="game-portal">
      <header className="game-portal__header">
        <Link to="/" className="game-portal__brand" aria-label="NAMYS — на главную"><Logo /></Link>
        <div className="game-portal__heading">
          <span className="game-portal__eyebrow">NAMYS · PLAY</span>
          <h1>{t.nav.game}</h1>
        </div>
        <Link to="/" className="game-portal__back"><span aria-hidden="true">←</span> {t.toHome}</Link>
      </header>
      <main className="game-portal__main">
        <iframe className="game-portal__frame" src="/game/index.html" title="Накажи коррупционера — сатирическая антистресс-игра" allow="fullscreen" />
      </main>
    </div>
  );
}
