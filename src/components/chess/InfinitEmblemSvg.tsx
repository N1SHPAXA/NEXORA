interface Props {
  className?: string;
  animated?: boolean;
}

export function InfinitEmblemSvg({ className = 'w-14 h-14', animated = true }: Props) {
  return (
    <svg
      viewBox="0 0 96 96"
      className={`${className} shrink-0`}
      aria-label="INFINIT Ultimate Intelligence Emblem"
    >
      <defs>
        <radialGradient id="infinitBgGlow" cx="50%" cy="50%" r="52%">
          <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.45" />
          <stop offset="55%" stopColor="#4C1D95" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#05060B" stopOpacity="1" />
        </radialGradient>
        <linearGradient id="infinitStrokeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#E9D5FF" />
          <stop offset="45%" stopColor="#A855F7" />
          <stop offset="100%" stopColor="#6D28D9" />
        </linearGradient>
        <linearGradient id="infinitEnergyGrad" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stopColor="#F5F3FF" />
          <stop offset="50%" stopColor="#C084FC" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
      </defs>

      {/* Obsidian core frame */}
      <rect
        x="4"
        y="4"
        width="88"
        height="88"
        rx="22"
        fill="url(#infinitBgGlow)"
        stroke="#A855F7"
        strokeOpacity="0.55"
        strokeWidth="2"
      />

      {/* Subtle geometric orbit */}
      <circle
        cx="48"
        cy="48"
        r="34"
        fill="none"
        stroke="#8B5CF6"
        strokeOpacity="0.28"
        strokeWidth="1.2"
        className={animated ? 'nexus-orbital-ring' : undefined}
      />
      <polygon
        points="48,12 79,30 79,66 48,84 17,66 17,30"
        fill="none"
        stroke="#6D28D9"
        strokeOpacity="0.32"
        strokeWidth="1"
      />

      {/* Base Infinity Path */}
      <path
        d="M 48 48 C 40 33, 21 33, 21 48 C 21 63, 40 63, 48 48 C 56 33, 75 33, 75 48 C 75 63, 56 63, 48 48 Z"
        fill="none"
        stroke="url(#infinitStrokeGrad)"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity="0.88"
      />

      {/* Subtle Traveling Energy Filament */}
      <path
        d="M 48 48 C 40 33, 21 33, 21 48 C 21 63, 40 63, 48 48 C 56 33, 75 33, 75 48 C 75 63, 56 63, 48 48 Z"
        fill="none"
        stroke="url(#infinitEnergyGrad)"
        strokeWidth="2.8"
        strokeLinecap="round"
        className={animated ? 'nexus-energy-stroke' : undefined}
      />

      {/* Center singularity core */}
      <circle cx="48" cy="48" r="3.2" fill="#F5F3FF" />
    </svg>
  );
}
