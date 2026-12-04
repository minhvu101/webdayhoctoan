import React, { memo } from 'react';

export const MathBackdrop: React.FC = memo(() => {
  return (
    <div
      className="pointer-events-none fixed inset-0 overflow-hidden z-0"
      style={{ contain: 'strict' }}
      aria-hidden="true"
    >
      {/* 5-Color Harmony: Deep Navy depth + Royal Purple identity + Cyan luminescence + Magenta energy + Gold warmth */}
      <div
        className="absolute inset-0"
        style={{
          background: [
            'radial-gradient(ellipse 68% 54% at 8% 12%, rgba(6, 182, 212, 0.16), transparent 62%)',
            'radial-gradient(ellipse 58% 58% at 72% 16%, rgba(124, 58, 237, 0.26), transparent 64%)',
            'radial-gradient(ellipse 46% 42% at 96% 8%, rgba(251, 191, 36, 0.14), transparent 58%)',
            'radial-gradient(ellipse 62% 52% at 84% 92%, rgba(217, 70, 239, 0.24), transparent 64%)',
            'radial-gradient(ellipse 52% 48% at 18% 92%, rgba(37, 99, 235, 0.20), transparent 62%)',
            'linear-gradient(135deg, #05091B 0%, #091130 48%, #150C38 100%)',
          ].join(', '),
        }}
      />

      {/* Precision glowing mathematical grid, curves, integrals, matrices & 3D geometry */}
      <svg
        className="absolute inset-0 w-full h-full opacity-[0.28]"
        viewBox="0 0 1440 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <pattern id="navyMathGrid" width="56" height="56" patternUnits="userSpaceOnUse">
            <path d="M 56 0 L 0 0 0 56" stroke="#38BDF8" strokeWidth="0.45" strokeOpacity="0.18" />
          </pattern>
          <linearGradient id="curveCyanGold" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#22D3EE" />
            <stop offset="55%" stopColor="#D946EF" />
            <stop offset="100%" stopColor="#FBBF24" />
          </linearGradient>
        </defs>
        <rect width="1440" height="900" fill="url(#navyMathGrid)" />

        {/* Left margin coordinate curve & integral */}
        <path d="M 52 175 L 52 385 M 24 345 L 185 345" stroke="#22D3EE" strokeWidth="1" strokeOpacity="0.65" />
        <path d="M 56 325 Q 108 195 174 285" stroke="url(#curveCyanGold)" strokeWidth="1.8" />
        <text x="32" y="206" fill="#7DD3FC" fontSize="14" fontFamily="serif" fontStyle="italic">b</text>
        <text x="32" y="340" fill="#7DD3FC" fontSize="14" fontFamily="serif" fontStyle="italic">a</text>
        <text x="34" y="472" fill="#38BDF8" fontSize="28" fontFamily="serif" fontStyle="italic" opacity="0.75">
          ∫ f(x)dx
        </text>

        {/* Bottom-left sine wave */}
        <path d="M 28 655 Q 78 580 128 655 T 228 655" stroke="#22D3EE" strokeWidth="1.4" strokeOpacity="0.6" />
        <text x="48" y="750" fill="#93C5FD" fontSize="16" fontFamily="serif" fontStyle="italic" opacity="0.7">
          y = f&apos;(x)
        </text>

        {/* Right margin 3D pyramid & matrix notation */}
        <polygon
          points="1358,245 1295,382 1412,402"
          stroke="#E879F9"
          strokeWidth="1.2"
          fill="rgba(217, 70, 239, 0.06)"
        />
        <line x1="1358" y1="245" x2="1342" y2="352" stroke="#FBBF24" strokeWidth="1" strokeDasharray="3 3" />
        <line x1="1295" y1="382" x2="1342" y2="352" stroke="#22D3EE" strokeWidth="0.9" strokeDasharray="3 3" />
        <line x1="1412" y1="402" x2="1342" y2="352" stroke="#22D3EE" strokeWidth="0.9" strokeDasharray="3 3" />

        <text x="1320" y="150" fill="#FDE68A" fontSize="13" fontFamily="monospace" opacity="0.55">
          ( 1  0  2 )
        </text>
        <text x="1320" y="170" fill="#FDE68A" fontSize="13" fontFamily="monospace" opacity="0.55">
          ( 0  1  α )
        </text>
        <text x="1320" y="190" fill="#FDE68A" fontSize="13" fontFamily="monospace" opacity="0.55">
          ( 4  3  1 )
        </text>

        {/* Bottom-right mathematical identity */}
        <text x="935" y="838" fill="#F0ABFC" fontSize="18" fontFamily="serif" fontStyle="italic" opacity="0.65">
          e² = πx²
        </text>
        <polygon
          points="1335,710 1280,820 1395,832"
          stroke="#22D3EE"
          strokeWidth="1.1"
          fill="rgba(34, 211, 238, 0.04)"
        />
        <line x1="1335" y1="710" x2="1325" y2="795" stroke="#FBBF24" strokeWidth="0.9" strokeDasharray="3 3" />
      </svg>
    </div>
  );
});

MathBackdrop.displayName = 'MathBackdrop';
