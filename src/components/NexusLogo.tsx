import { useId } from 'react';

interface NexusLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  animated?: boolean;
  className?: string;
}

export function NexusMark({
  size = 'md',
  animated = true,
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  animated?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const dims =
    size === 'sm'
      ? 'h-7 w-7'
      : size === 'lg'
        ? 'h-11 w-11'
        : size === 'xl'
          ? 'h-14 w-14'
          : 'h-9 w-9';

  return (
    <div
      className={`relative inline-flex items-center justify-center rounded-xl bg-[#05060C] border border-violet-400/25 shadow-[0_0_24px_-6px_rgba(139,92,246,0.58)] overflow-hidden shrink-0 transition-all duration-200 group-hover/logo:scale-105 group-hover/logo:border-sky-400/55 group-hover/logo:shadow-[0_0_28px_-4px_rgba(56,189,248,0.65)] ${dims} ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_22%_18%,rgba(56,189,248,0.22),transparent_56%),radial-gradient(circle_at_80%_82%,rgba(139,92,246,0.28),transparent_60%)]"
      />
      <svg
        viewBox="0 0 64 64"
        className="relative z-10 h-[84%] w-[84%]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`nxr_edge_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="48%" stopColor="#818CF8" />
            <stop offset="100%" stopColor="#A855F7" />
          </linearGradient>
          <linearGradient id={`nxr_left_facet_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1E293B" />
            <stop offset="100%" stopColor="#090D1A" />
          </linearGradient>
          <linearGradient id={`nxr_diag_facet_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="52%" stopColor="#6366F1" />
            <stop offset="100%" stopColor="#A855F7" />
          </linearGradient>
          <linearGradient id={`nxr_right_facet_${uid}`} x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#2E1A4D" />
            <stop offset="100%" stopColor="#090B16" />
          </linearGradient>
          <linearGradient id={`nxr_sheen_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#E0F2FE" stopOpacity="0.95" />
            <stop offset="55%" stopColor="#C4B5FD" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#A855F7" stopOpacity="0.95" />
          </linearGradient>
          <filter id={`nxr_glow_${uid}`} x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="1.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Sculpted NEXORA faceted N-prism emblem */}
        <g filter={`url(#nxr_glow_${uid})`}>
          {/* Left obsidian vertical blade with inner bevel */}
          <polygon
            points="12,52 12,18 22,12 22,46"
            fill={`url(#nxr_left_facet_${uid})`}
            stroke="#38BDF8"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <polygon
            points="12,52 22,46 17,33"
            fill="#0F172A"
            opacity="0.9"
          />
          <polygon
            points="12,18 22,12 17,33"
            fill="#334155"
            opacity="0.55"
          />

          {/* Right obsidian vertical blade with inner violet bevel */}
          <polygon
            points="42,18 52,12 52,46 42,52"
            fill={`url(#nxr_right_facet_${uid})`}
            stroke="#A855F7"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <polygon
            points="42,18 52,12 47,31"
            fill="#3B2563"
            opacity="0.6"
          />
          <polygon
            points="42,52 52,46 47,31"
            fill="#0D1020"
            opacity="0.92"
          />

          {/* Central electric-blue to violet prism diagonal connecting N */}
          <polygon
            points="12,18 22,12 52,46 42,52"
            fill={`url(#nxr_diag_facet_${uid})`}
            stroke={`url(#nxr_sheen_${uid})`}
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          {/* Crisp dark glass internal fold along the diagonal for architectural depth */}
          <polygon
            points="12,18 22,12 36,34 26,34"
            fill="#0B1022"
            opacity="0.46"
          />
          <polygon
            points="52,46 42,52 28,30 38,30"
            fill="#0B0A1F"
            opacity="0.5"
          />

          {/* Razor specular ridge along the diagonal fold */}
          <path
            d="M13 18.5 L42.5 51.5"
            fill="none"
            stroke="#BAE6FD"
            strokeWidth="0.95"
            strokeLinecap="round"
            opacity="0.88"
          />
          <path
            d="M21.5 12.5 L51 45.5"
            fill="none"
            stroke="#E9D5FF"
            strokeWidth="0.95"
            strokeLinecap="round"
            opacity="0.82"
          />

          {/* Subtle travelling energy pulse across the sculpted prism perimeter */}
          {animated && (
            <path
              d="M12 52 V18 L22 12 L42 35 V18 L52 12 V46 L42 52 L22 29 V46 Z"
              fill="none"
              stroke={`url(#nxr_edge_${uid})`}
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
              className="nexus-energy-stroke"
            />
          )}
        </g>
      </svg>
    </div>
  );
}

export function NexusLogo({
  size = 'md',
  showWordmark = true,
  animated = true,
  className = '',
}: NexusLogoProps) {
  const textClass =
    size === 'sm'
      ? 'text-base'
      : size === 'lg'
        ? 'text-2xl'
        : 'text-xl';

  return (
    <span
      className={`group/logo inline-flex items-center gap-2.5 select-none ${
        animated ? 'nexus-logo-enter' : ''
      } ${className}`}
    >
      <NexusMark size={size} animated={animated} />
      {showWordmark && (
        <span
          className={`font-display ${textClass} font-extrabold tracking-[0.1em] transition-transform duration-200 group-hover/logo:translate-x-0.5 ${
            animated ? 'nexus-wordmark-sweep' : 'text-white'
          }`}
        >
          NEXORA
        </span>
      )}
    </span>
  );
}

export function NexusLoader({ label = 'Loading NEXORA...' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center py-6 gap-3"
    >
      <div className="nexus-loader-pulse">
        <NexusMark size="xl" animated />
      </div>
      <p className="text-xs font-medium tracking-wide text-slate-400">{label}</p>
    </div>
  );
}
