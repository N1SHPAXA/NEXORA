import type { GameCategory } from '../types';

interface Props {
  thumbnailUrl: string;
  title: string;
  category: GameCategory;
  className?: string;
}

const CATEGORY_THEMES: Record<GameCategory, { bg: string; accent: string; grid: string }> = {
  'Open World': { bg: '#0F223A', accent: '#38BDF8', grid: '#1E3A5F' },
  Obby: { bg: '#0E1C2F', accent: '#06B6D4', grid: '#164E63' },
  Racing: { bg: '#221528', accent: '#F59E0B', grid: '#4C1D95' },
  Survival: { bg: '#10211A', accent: '#10B981', grid: '#14532D' },
  Simulator: { bg: '#18142C', accent: '#0EA5E9', grid: '#312E81' },
  'Battle Arena': { bg: '#201318', accent: '#EF4444', grid: '#450A0A' },
  Roleplay: { bg: '#132436', accent: '#F59E0B', grid: '#1E3A5F' },
  Tycoon: { bg: '#112233', accent: '#06B6D4', grid: '#164E63' },
};

export function WorldThumbnail({ thumbnailUrl, title, category, className = '' }: Props) {
  const isImage = thumbnailUrl && !thumbnailUrl.startsWith('procedural:');
  const theme = CATEGORY_THEMES[category] || CATEGORY_THEMES['Open World'];

  if (isImage) {
    return (
      <img
        src={thumbnailUrl}
        alt={title}
        referrerPolicy="no-referrer"
        className={`w-full h-full object-cover ${className}`}
      />
    );
  }

  return (
    <div
      className={`relative w-full h-full overflow-hidden flex items-center justify-center ${className}`}
      style={{
        background: `radial-gradient(circle at 70% 25%, ${theme.grid}, ${theme.bg} 75%)`,
      }}
    >
      <svg
        viewBox="0 0 320 240"
        className="w-full h-full opacity-90"
        aria-hidden="true"
      >
        <defs>
          <pattern id={`grid-${category}`} width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M 32 0 L 0 0 0 32" fill="none" stroke={theme.accent} strokeOpacity="0.14" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="320" height="240" fill={`url(#grid-${category})`} />
        {category === 'Simulator' ? (
          <g transform="translate(160,115)">
            <polygon points="0,-62 44,-16 26,48 -26,48 -44,-16" fill={theme.accent} fillOpacity="0.22" stroke={theme.accent} strokeWidth="2" />
            <polygon points="0,-42 26,-8 14,32 -14,32 -26,-8" fill={theme.accent} fillOpacity="0.35" />
            <circle cx="0" cy="0" r="68" fill="none" stroke={theme.accent} strokeOpacity="0.25" strokeDasharray="6 6" />
          </g>
        ) : (
          <g transform="translate(160,120)">
            <rect x="-78" y="-34" width="60" height="68" rx="4" fill={theme.accent} fillOpacity="0.18" stroke={theme.accent} strokeWidth="1.5" />
            <rect x="18" y="-48" width="60" height="82" rx="4" fill="#38BDF8" fillOpacity="0.2" stroke="#38BDF8" strokeWidth="1.5" />
            <rect x="-110" y="34" width="220" height="10" rx="2" fill={theme.accent} fillOpacity="0.4" />
          </g>
        )}
      </svg>
    </div>
  );
}
