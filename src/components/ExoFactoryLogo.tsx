import { useId } from 'react';

interface ExoFactoryLogoProps {
  className?: string;
}

export function ExoFactoryLogo({ className = 'w-12 h-12' }: ExoFactoryLogoProps) {
  const uid = useId().replace(/:/g, '');
  const barViolet = `${uid}-bar-violet`;
  const barBlue = `${uid}-bar-blue`;
  const barGreen = `${uid}-bar-green`;
  const gearGrad = `${uid}-gear-grad`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="ExoFactory logo"
      className={className}
    >
      <defs>
        <linearGradient id={barViolet} x1="6" y1="22" x2="26" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5B21B6" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id={barBlue} x1="10" y1="38" x2="40" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1D4ED8" />
          <stop offset="55%" stopColor="#1070FF" />
          <stop offset="100%" stopColor="#0EA5E9" />
        </linearGradient>
        <linearGradient id={barGreen} x1="16" y1="50" x2="50" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#15803D" />
          <stop offset="50%" stopColor="#22C55E" />
          <stop offset="100%" stopColor="#65A30D" />
        </linearGradient>
        <linearGradient id={gearGrad} x1="27" y1="27" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7C3AED" />
          <stop offset="48%" stopColor="#0EA5E9" />
          <stop offset="100%" stopColor="#4EA92D" />
        </linearGradient>
      </defs>

      {/* Stepped diagonal ExoSystems-inspired assembly bars */}
      <g transform="rotate(-45 24 24)">
        <rect x="8" y="8" width="16" height="8.5" rx="2.5" fill={`url(#${barViolet})`} />
        <rect x="4" y="19" width="28" height="8.5" rx="2.5" fill={`url(#${barBlue})`} />
        <rect x="6" y="30" width="24" height="8.5" rx="2.5" fill={`url(#${barGreen})`} />
      </g>

      {/* Tech/manufacturing gear + ExoNovel-inspired connected fabrication nodes (transparent core) */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M40.5 25.5h5l1.1 3.4a13.4 13.4 0 0 1 2.9 1.2l3-1.8 3.5 3.5-1.8 3c.5.9.9 1.9 1.2 2.9l3.4 1.1v5l-3.4 1.1a13.4 13.4 0 0 1-1.2 2.9l1.8 3-3.5 3.5-3-1.8c-.9.5-1.9.9-2.9 1.2l-1.1 3.4h-5l-1.1-3.4a13.4 13.4 0 0 1-2.9-1.2l-3 1.8-3.5-3.5 1.8-3a13.4 13.4 0 0 1-1.2-2.9l-3.4-1.1v-5l3.4-1.1c.3-1 .7-2 1.2-2.9l-1.8-3 3.5-3.5 3 1.8c.9-.5 1.9-.9 2.9-1.2l1.1-3.4Zm2.5 7.7a8.6 8.6 0 1 0 0 17.2 8.6 8.6 0 0 0 0-17.2Z"
        fill={`url(#${gearGrad})`}
      />

      {/* Inner connected circuit/node dumbbell inside gear aperture */}
      <circle cx="39.8" cy="39.8" r="2.2" fill="#0EA5E9" />
      <circle cx="46.2" cy="43.8" r="2.2" fill="#4EA92D" />
      <path
        d="M41.6 40.9L44.4 42.7"
        stroke="#38BDF8"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="46.2" cy="37.8" r="1.35" fill="#7C3AED" />
    </svg>
  );
}
