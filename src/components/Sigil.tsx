import { useId } from 'react'

export function Sigil({ size = 148, constellation = false, title = 'Talos' }: { size?: number; constellation?: boolean; title?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <span className="sigil-wrap">
      <svg className={constellation ? 'sigil drawing' : 'sigil'} width={size} height={size} viewBox="0 0 200 200" role="img" aria-label={title}>
        <defs>
          <linearGradient id={`${id}b`} x1="12%" y1="0%" x2="88%" y2="100%">
            <stop offset="0%" stopColor="#fff1d2" />
            <stop offset="36%" stopColor="#e4b56a" />
            <stop offset="70%" stopColor="#9a6230" />
            <stop offset="100%" stopColor="#4e3012" />
          </linearGradient>
          <linearGradient id={`${id}d`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6a4320" />
            <stop offset="100%" stopColor="#2a180c" />
          </linearGradient>
          <radialGradient id={`${id}g`} cx="38%" cy="30%" r="55%">
            <stop offset="0%" stopColor="#fff8e8" stopOpacity="0.85" />
            <stop offset="55%" stopColor="#fff8e8" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#fff8e8" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${id}s`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#b7f3ff" stopOpacity="0" />
            <stop offset="50%" stopColor="#e7fdff" />
            <stop offset="100%" stopColor="#b7f3ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        {constellation ? (
          <g className="constellation" fill="none" stroke="#e7c78f" strokeWidth="0.9">
            <path d="M14 48 L52 24 L86 40 L132 16 L186 52" />
            <path d="M52 24 L58 78" />
            <path d="M132 16 L128 70" />
            <path d="M18 158 L64 176 L136 170 L184 146" />
            <circle cx="14" cy="48" r="2" fill="#e7c78f" stroke="none" />
            <circle cx="52" cy="24" r="2.2" fill="#f7f2ea" stroke="none" />
            <circle cx="132" cy="16" r="2" fill="#e7c78f" stroke="none" />
            <circle cx="186" cy="52" r="1.8" fill="#b7f3ff" stroke="none" />
            <circle cx="18" cy="158" r="1.7" fill="#e7c78f" stroke="none" />
            <circle cx="184" cy="146" r="2" fill="#f7f2ea" stroke="none" />
          </g>
        ) : null}
        <g>
          <path d="M100 8 C103 26 122 34 136 26 C118 38 110 56 110 70 H90 C90 56 82 38 64 26 C78 34 97 26 100 8Z" fill={`url(#${id}b)`} />
          <path d="M100 22 C74 24 56 46 54 70 C52 92 64 108 78 116 L82 124 H118 L122 116 C136 108 148 92 146 70 C144 46 126 24 100 22Z" fill={`url(#${id}b)`} />
          <path d="M100 32 C80 34 66 50 65 70 C64 86 72 100 84 108 V118 H116 V108 C128 100 136 86 135 70 C134 50 120 34 100 32Z" fill={`url(#${id}d)`} />
          <path d="M58 78 C34 88 30 118 46 132 L74 116 Z" fill={`url(#${id}b)`} />
          <path d="M142 78 C166 88 170 118 154 132 L126 116 Z" fill={`url(#${id}b)`} />
          <path d="M72 118 H128 L140 156 H60 Z" fill={`url(#${id}b)`} />
          <path d="M64 132 H136 M62 144 H138" stroke="#2a180c" strokeOpacity="0.45" strokeWidth="2" />
          <path d="M100 26 V74" stroke="#fff1d4" strokeOpacity="0.45" strokeWidth="1.4" />
          <rect x="74" y="72" width="52" height="9" rx="2" fill="#07060d" />
          <rect x="76" y="75" width="48" height="2.4" fill={`url(#${id}s)`} />
          <circle cx="78" cy="58" r="2" fill="#5c3a16" />
          <circle cx="122" cy="58" r="2" fill="#5c3a16" />
          <ellipse cx="84" cy="52" rx="22" ry="14" fill={`url(#${id}g)`} />
        </g>
      </svg>
    </span>
  )
}
