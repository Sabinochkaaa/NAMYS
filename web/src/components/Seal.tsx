/**
 * Знак NAMYS — круглая печать (мөр). Печать — то, чем заверяют документ,
 * который уходит в госорган; поэтому это и логотип, и «штамп» на экране отправки.
 * Государственная символика намеренно не используется.
 */
export function Seal({ size = 32, label, className = '' }: { size?: number; label?: string; className?: string }) {
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);
  return (
    <svg
      className={`seal ${className}`}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="60" cy="60" r="56" fill="none" stroke="currentColor" strokeWidth="4" />
      <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
        {ticks.map((a) => (
          <line key={a} x1="60" y1="10" x2="60" y2={a % 30 === 0 ? 19 : 15} transform={`rotate(${a} 60 60)`} />
        ))}
      </g>
      <circle cx="60" cy="60" r="38" fill="none" stroke="currentColor" strokeWidth="2.5" />
      {/* N, собранная из трёх штрихов, как резьба печати */}
      <path d="M45 78V42h6l18 24V42h6v36h-6L51 54v24z" fill="currentColor" />
    </svg>
  );
}

/** Печать со словом по кругу — для экрана «Обращение отправлено» */
export function Stamp({ text, size = 148 }: { text: string; size?: number }) {
  const id = 'stamp-arc';
  return (
    <svg className="stamp" width={size} height={size} viewBox="0 0 160 160" aria-hidden="true">
      <defs>
        <path id={id} d="M80,80 m-58,0 a58,58 0 1,1 116,0 a58,58 0 1,1 -116,0" />
      </defs>
      <circle cx="80" cy="80" r="76" fill="none" stroke="currentColor" strokeWidth="4" />
      <circle cx="80" cy="80" r="44" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <text fontSize="13" fontWeight="700" fill="currentColor">
        <textPath href={`#${id}`} startOffset="0" textLength="360" lengthAdjust="spacing">{`${text} • NAMYS • ${text} • NAMYS •`}</textPath>
      </text>
      <path d="M62 98V62h7l22 26V62h7v36h-7L69 72v26z" fill="currentColor" />
    </svg>
  );
}
