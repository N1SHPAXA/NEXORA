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
      className={`relative inline-flex items-center justify-center rounded-xl bg-[#0D111F] border border-violet-400/25 shadow-[0_0_20px_-6px_rgba(124,58,237,0.55)] overflow-hidden shrink-0 transition-all duration-200 group-hover/logo:scale-105 group-hover/logo:border-violet-400/55 group-hover/logo:shadow-[0_0_26px_-4px_rgba(99,102,241,0.75)] ${dims} ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(59,130,246,0.28),transparent_55%),radial-gradient(circle_at_75%_80%,rgba(168,85,247,0.28),transparent_60%)]"
      />
      <svg
        viewBox="0 0 64 64"
        className="relative z-10 h-[82%] w-[82%]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`nx_grad_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60A5FA" />
            <stop offset="50%" stopColor="#818CF8" />
            <stop offset="100%" stopColor="#C084FC" />
          </linearGradient>
          <linearGradient id={`nx_arc_${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#A855F7" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#60A5FA" stopOpacity="0.15" />
          </linearGradient>
          <filter id={`nx_glow_${uid}`} x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="1.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Subtle orbital ring echoing the original NEXUS cosmic portal */}
        <ellipse
          cx="32"
          cy="32"
          rx="26"
          ry="13"
          transform="rotate(-24 32 32)"
          fill="none"
          stroke={`url(#nx_arc_${uid})`}
          strokeWidth="1.2"
          opacity="0.4"
        />
        {animated && (
          <ellipse
            cx="32"
            cy="32"
            rx="26"
            ry="13"
            transform="rotate(-24 32 32)"
            fill="none"
            stroke="#A5B4FC"
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.85"
            className="nexus-orbital-ring"
          />
        )}

        {/* Core NEXUS N-pillars & diagonal cross-slash */}
        <g filter={`url(#nx_glow_${uid})`} strokeLinecap="round" strokeLinejoin="round">
          {/* Left vertical blade */}
          <path
            d="M18 49 V15 L32 33"
            fill="none"
            stroke={`url(#nx_grad_${uid})`}
            strokeWidth="4.4"
          />
          {/* Right vertical blade */}
          <path
            d="M46 15 V49 L32 31"
            fill="none"
            stroke={`url(#nx_grad_${uid})`}
            strokeWidth="4.4"
          />
          {/* Intersecting energetic cross-slash */}
          <path
            d="M13 39 L51 25"
            fill="none"
            stroke="#C4B5FD"
            strokeWidth="2.1"
            opacity="0.85"
          />
          {/* Electric pulse traveling across the N */}
          {animated && (
            <path
              d="M18 49 V15 L46 49 V15"
              fill="none"
              stroke="#E0E7FF"
              strokeWidth="2.2"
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
          className={`font-display ${textClass} font-extrabold tracking-[0.06em] transition-transform duration-200 group-hover/logo:translate-x-0.5 ${
            animated ? 'nexus-wordmark-sweep' : 'text-white'
          }`}
        >
          NEXUS
        </span>
      )}
    </span>
  );
}

export function NexusLoader({ label = 'Loading arcade catalog...' }: { label?: string }) {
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
