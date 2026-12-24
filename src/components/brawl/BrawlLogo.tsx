import { useId } from 'react';

interface BrawlMarkProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  active?: boolean;
  animated?: boolean;
  scanning?: boolean;
  className?: string;
}

/**
 * Dimensional NEXORA × BRAWL emblem.
 * Shares NEXORA's obsidian frame, orbital ring, and electric blue→indigo→purple
 * spectrum while forming a sharp, recognizable geometric "B" / knight-blade core.
 */
export function BrawlMark({
  size = 'md',
  active = true,
  animated = true,
  scanning = false,
  className = '',
}: BrawlMarkProps) {
  const uid = useId().replace(/:/g, '');
  const dims =
    size === 'xs'
      ? 'h-5 w-5 rounded-md'
      : size === 'sm'
        ? 'h-7 w-7 rounded-lg'
        : size === 'lg'
          ? 'h-11 w-11 rounded-2xl'
          : size === 'xl'
            ? 'h-14 w-14 rounded-2xl'
            : 'h-9 w-9 rounded-xl';

  const frameStyle = active
    ? scanning
      ? 'border-purple-300/80 bg-[#0A0818] shadow-[inset_0_1px_0_rgba(243,232,255,0.3),0_0_24px_-4px_rgba(168,85,247,0.85),0_0_12px_-4px_rgba(56,189,248,0.55)]'
      : 'border-violet-400/50 bg-[#0A0916] shadow-[inset_0_1px_0_rgba(233,213,255,0.22),0_0_20px_-6px_rgba(139,92,246,0.75)]'
    : 'border-white/15 bg-[#08090F] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] opacity-75';

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden border transition-all duration-200 group-hover/brawl:scale-105 group-hover/brawl:border-purple-300/75 ${dims} ${frameStyle} ${className}`}
    >
      {/* Internal electric blue & violet atmospheric rim lighting */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 transition-opacity duration-200 ${
          active
            ? 'opacity-100 bg-[radial-gradient(circle_at_24%_18%,rgba(59,130,246,0.42),transparent_54%),radial-gradient(circle_at_78%_82%,rgba(192,132,252,0.42),transparent_56%)]'
            : 'opacity-40 bg-[radial-gradient(circle_at_30%_25%,rgba(100,116,139,0.24),transparent_60%)]'
        }`}
      />

      <svg
        viewBox="0 0 64 64"
        className="relative z-10 h-[84%] w-[84%]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`br_main_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={active ? '#60A5FA' : '#94A3B8'} />
            <stop offset="48%" stopColor={active ? '#818CF8' : '#64748B'} />
            <stop offset="100%" stopColor={active ? '#C084FC' : '#475569'} />
          </linearGradient>
          <linearGradient id={`br_edge_${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={active ? '#38BDF8' : '#64748B'} stopOpacity="0.2" />
            <stop offset="50%" stopColor={active ? '#D8B4FE' : '#94A3B8'} stopOpacity="0.95" />
            <stop offset="100%" stopColor={active ? '#60A5FA' : '#64748B'} stopOpacity="0.2" />
          </linearGradient>
          <linearGradient id={`br_core_${uid}`} x1="20%" y1="0%" x2="80%" y2="100%">
            <stop offset="0%" stopColor="#F5F3FF" />
            <stop offset="55%" stopColor="#C084FC" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>
          <filter id={`br_glow_${uid}`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={scanning ? '2.2' : '1.4'} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Hexagonal tactical energy crest (echoes NEXORA precision) */}
        <polygon
          points="32,4 56,17.5 56,46.5 32,60 8,46.5 8,17.5"
          fill="none"
          stroke={`url(#br_edge_${uid})`}
          strokeWidth="1.5"
          opacity={active ? '0.68' : '0.32'}
        />

        {/* Orbital energy arc inherited from NEXORA logo */}
        <ellipse
          cx="32"
          cy="32"
          rx="25.5"
          ry="11.5"
          transform="rotate(-26 32 32)"
          fill="none"
          stroke={`url(#br_edge_${uid})`}
          strokeWidth="1.1"
          opacity={active ? '0.45' : '0.18'}
        />
        {active && animated && (
          <ellipse
            cx="32"
            cy="32"
            rx="25.5"
            ry="11.5"
            transform="rotate(-26 32 32)"
            fill="none"
            stroke={scanning ? '#E9D5FF' : '#A5B4FC'}
            strokeWidth={scanning ? '2' : '1.5'}
            strokeLinecap="round"
            opacity="0.9"
            className="nexus-orbital-ring"
          />
        )}

        {/* Geometric BRAWL Emblem: Twin NEXORA pillars forged into an armored "B" */}
        <g filter={active ? `url(#br_glow_${uid})` : undefined}>
          {/* Left blade spine (shared N-blade silhouette) */}
          <path
            d="M19 48 V16 L24 12.5 V48 Z"
            fill={`url(#br_main_${uid})`}
            opacity={active ? '0.96' : '0.65'}
          />
          {/* Upper crown facet of B */}
          <path
            d="M24 15 H36.5 C43.2 15 47 18.8 47 23.6 C47 27.6 44.3 30.6 39.8 31.6 L24 31.6"
            fill="none"
            stroke={`url(#br_main_${uid})`}
            strokeWidth="4.3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {/* Lower armored facet of B */}
          <path
            d="M24 32.4 H38.2 C45.2 32.4 49 36.2 49 41.2 C49 46.1 45 49 37.8 49 H20.5"
            fill="none"
            stroke={`url(#br_main_${uid})`}
            strokeWidth="4.3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {/* Diagonal lightning cross-slash unifying NEXORA energy language */}
          <path
            d="M12.5 39.5 L51.5 23.5"
            fill="none"
            stroke={active ? `url(#br_core_${uid})` : '#94A3B8'}
            strokeWidth={active ? '2.2' : '1.5'}
            strokeLinecap="round"
            opacity={active ? '0.95' : '0.4'}
          />
          {/* Live energy pulse tracing the B perimeter when active */}
          {active && animated && (
            <path
              d="M20 48 V15 H36.5 C43.2 15 47 18.8 47 23.6 C47 28 43.8 31.4 39 32 C45.2 32.6 49 36.2 49 41.2 C49 46.1 45 49 37.8 49 H20"
              fill="none"
              stroke="#F3E8FF"
              strokeWidth="1.9"
              strokeLinecap="round"
              className="brawl-logo-energy"
            />
          )}
        </g>

        {/* Apex crown spark node */}
        <circle
          cx="32"
          cy="8"
          r="2"
          fill={active ? '#E9D5FF' : '#64748B'}
          opacity={active ? '0.92' : '0.35'}
        />
      </svg>
    </div>
  );
}

interface BrawlLogoProps {
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  animated?: boolean;
  scanning?: boolean;
  showWordmark?: boolean;
  subtitle?: string;
  className?: string;
}

/**
 * Full NEXORA × BRAWL brand lockup with futuristic typography & dimensional purple/blue lighting.
 */
export function BrawlLogo({
  size = 'md',
  active = true,
  animated = true,
  scanning = false,
  showWordmark = true,
  subtitle,
  className = '',
}: BrawlLogoProps) {
  const titleSize =
    size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-xl sm:text-2xl' : 'text-lg';

  return (
    <span
      className={`group/brawl inline-flex items-center gap-2.5 select-none ${
        animated ? 'nexus-logo-enter' : ''
      } ${className}`}
    >
      <BrawlMark size={size} active={active} animated={animated} scanning={scanning} />
      {showWordmark && (
        <span className="min-w-0 leading-none">
          <span className="flex items-baseline gap-1.5">
            <span
              className={`font-display ${titleSize} font-black tracking-[0.14em] uppercase ${
                active && animated ? 'brawl-wordmark-sweep' : active ? 'text-white' : 'text-slate-400'
              }`}
            >
              BRAWL
            </span>
            <span className="font-mono text-[9px] font-bold tracking-[0.2em] uppercase text-sky-300/80">
              NX
            </span>
          </span>
          {subtitle && (
            <span className="mt-1 block truncate text-[10px] font-medium tracking-[0.04em] text-slate-400">
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
