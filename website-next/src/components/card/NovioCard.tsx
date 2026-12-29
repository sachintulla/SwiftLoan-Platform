import { useId } from 'react';
import './card.css';

/**
 * The novio DCB Bank RuPay Select card, drawn (no image file), turning slowly on its own axis:
 * the front, then the back with "90% of your FD as credit limit". Under prefers-reduced-motion it
 * rests showing the front (card.css). The words on the card are part of the artwork and stay as printed.
 */
export function NovioCard({ width, label }: { width: number; label: string }) {
  const id = useId().replace(/:/g, '');
  const height = Math.round((width * 875) / 545);
  const radius = Math.round(width * 0.048);
  const g = (name: string) => `nc-${name}-${id}`;
  return (
    <div className="nc-tilt" style={{ width, height }}>
      <div className="nc-spin">
        <div className="nc-face" style={{ borderRadius: radius }}>
          <svg role="img" aria-label={label} viewBox="0 0 545 875" fontFamily="Inter, system-ui, sans-serif">
            <defs>
              <linearGradient id={g('bg')} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#38383A" />
                <stop offset="1" stopColor="#28282A" />
              </linearGradient>
              <linearGradient id={g('flame')} gradientUnits="userSpaceOnUse" x1="40" y1="868" x2="400" y2="300">
                <stop offset="0" stopColor="#FFE23A" />
                <stop offset="0.3" stopColor="#F7982B" />
                <stop offset="0.58" stopColor="#EE4A2F" />
                <stop offset="0.8" stopColor="#F58A2A" />
                <stop offset="1" stopColor="#FFDC3A" />
              </linearGradient>
              <linearGradient id={g('chip')} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#FBEA9A" />
                <stop offset="1" stopColor="#D9B13C" />
              </linearGradient>
              <linearGradient id={g('logo')} gradientUnits="userSpaceOnUse" x1="186" y1="100" x2="238" y2="4">
                <stop offset="0" stopColor="#FFD23A" />
                <stop offset="0.3" stopColor="#F26A2B" />
                <stop offset="0.6" stopColor="#EE4A2F" />
                <stop offset="1" stopColor="#FFDC3A" />
              </linearGradient>
            </defs>
            <rect x="0" y="0" width="545" height="875" rx="26" fill={`url(#${g('bg')})`} />
            <path d="M0 740 C 45 620, 148 512, 240 438 C 180 560, 122 720, 104 875 L 26 875 Q 0 875 0 849 Z" fill={`url(#${g('flame')})`} />
            <path d="M240 438 C 262 372, 330 286, 396 296 C 440 304, 436 356, 392 380 C 345 404, 292 412, 240 438 Z" fill={`url(#${g('flame')})`} />
            <g transform="translate(44,46) scale(0.44)">
              <path d="M10 100 V55 a25 25 0 0 1 50 0 V100" fill="none" stroke="#FFFFFF" strokeWidth="20" />
              <circle cx="115" cy="65" r="25" fill="none" stroke="#FFFFFF" strokeWidth="20" />
              <path d="M150 30 L172 30 L197 100 L179 100 Z" fill="#FFFFFF" />
              <path d="M181 90 Q182 102 194 100 C 205 80, 213 55, 217 32 C 204 44, 186 68, 181 90 Z" fill={`url(#${g('logo')})`} />
              <path d="M217 32 C 218 20, 226 6, 236 3 C 243 2, 243 10, 239 16 C 233 24, 225 28, 217 32 Z" fill={`url(#${g('logo')})`} />
              <rect x="229" y="34" width="20" height="66" fill="#FFFFFF" />
              <circle cx="292" cy="65" r="25" fill="none" stroke="#FFFFFF" strokeWidth="20" />
            </g>
            <rect x="318" y="50" width="190" height="46" fill="none" stroke="#FFFFFF" strokeWidth="2.5" />
            <text x="413" y="84" fontSize="30" fontWeight="700" fill="#FFFFFF" textAnchor="middle" textLength="166" lengthAdjust="spacingAndGlyphs">DCB BANK</text>
            <rect x="265" y="124" width="78" height="104" rx="12" fill={`url(#${g('chip')})`} />
            <path d="M265 160 H290 M265 192 H290 M343 160 H318 M343 192 H318 M290 124 V150 Q290 160 300 160 H308 Q318 160 318 150 V124 M290 228 V202 Q290 192 300 192 H308 Q318 192 318 202 V228" fill="none" stroke="#B8902A" strokeWidth="2" />
            <path d="M386 158 L412 176 L386 194 Z" fill="#F47B20" />
            <path d="M404 162 L426 176 L404 190 L412 176 Z" fill="#2FA84F" />
            <path d="M452 156 q10 20 0 40 M468 148 q16 28 0 56 M484 140 q22 36 0 72 M500 132 q28 44 0 88" fill="none" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" />
            <text x="468" y="792" fontSize="70" fontWeight="800" fontStyle="italic" fill="#FFFFFF" textAnchor="end" textLength="158" lengthAdjust="spacingAndGlyphs">RuPay</text>
            <path d="M474 744 L490 768 L474 792 Z" fill="#F47B20" />
            <path d="M486 744 L502 768 L486 792 L494 768 Z" fill="#2FA84F" />
            <text x="502" y="846" fontSize="28" fontWeight="800" fill="#FFFFFF" textAnchor="end" letterSpacing="1">SELECT</text>
          </svg>
          <div className="nc-shine" aria-hidden="true" />
        </div>
        <div className="nc-face nc-back" style={{ borderRadius: radius }}>
          <svg aria-hidden="true" focusable="false" viewBox="0 0 545 875" fontFamily="Inter, system-ui, sans-serif">
            <rect x="0" y="0" width="545" height="875" rx="26" fill="#2C2C2E" />
            <rect x="0" y="90" width="545" height="110" fill="#0E0E10" />
            <rect x="46" y="250" width="330" height="60" rx="6" fill="#E9E9EC" />
            <text x="46" y="760" fontSize="38" fontWeight="700" fill="#FFD23F">90% of your FD</text>
            <text x="46" y="808" fontSize="38" fontWeight="700" fill="#FFD23F">as credit limit</text>
          </svg>
        </div>
      </div>
    </div>
  );
}

/** The card on its glowing stage (the pulse and the small floating lights are decoration). */
export function CardStage({ width, label, pulse, sparkle }: { width: number; label: string; pulse: number; sparkle?: boolean }) {
  return (
    <div className="nc-stage">
      <div className="nc-pulse" aria-hidden="true" style={{ width: pulse }} />
      <div className="nc-dot nc-float" aria-hidden="true" style={{ top: '12%', left: '13%', width: 13, height: 13, background: '#F5C563', boxShadow: '0 0 18px #F5C563' }} />
      <div className="nc-dot nc-float2" aria-hidden="true" style={{ bottom: '14%', right: '11%', width: 10, height: 10, background: '#7FE3C4', boxShadow: '0 0 16px #7FE3C4' }} />
      {sparkle && <div className="nc-dot nc-float2" aria-hidden="true" style={{ top: '20%', right: '20%', width: 6, height: 6, background: '#FFFFFF', boxShadow: '0 0 12px #FFFFFF' }} />}
      <NovioCard width={width} label={label} />
    </div>
  );
}

export function Tick({ size = 14, color = '#7FE3C4' }: { size?: number; color?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12l5 5 9-10" />
    </svg>
  );
}

export function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="nc-x" aria-label={label} onClick={onClick}>
      <span>
        <svg aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </span>
    </button>
  );
}
