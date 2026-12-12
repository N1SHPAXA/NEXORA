import type { ChessBotProfile } from '../../types/chess';
import { InfinitEmblemSvg } from './InfinitEmblemSvg';

interface Props {
  bot: Pick<
    ChessBotProfile,
    'avatarAccent' | 'avatarSecondary' | 'avatarMotif' | 'name' | 'avatarImage' | 'isFinalBoss' | 'isInfinit'
  >;
  className?: string;
}

export function BotAvatarSvg({ bot, className = 'w-11 h-11' }: Props) {
  if (bot.isInfinit) {
    return <InfinitEmblemSvg className={className} animated />;
  }
  if (bot.avatarImage) {
    return (
      <div
        className={`${className} shrink-0 overflow-hidden rounded-2xl border ${
          bot.isFinalBoss
            ? 'border-violet-400/70 shadow-[0_0_24px_-4px_rgba(168,85,247,0.75)]'
            : 'border-white/20'
        } bg-[#090B14]`}
      >
        <img
          src={bot.avatarImage}
          alt={bot.name}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const gradId = `botgrad-${bot.name.replace(/[^a-zA-Z0-9]/g, '')}-${bot.avatarMotif}`;
  return (
    <svg
      viewBox="0 0 64 64"
      className={`${className} shrink-0`}
      aria-label={`${bot.name} avatar`}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={bot.avatarAccent} />
          <stop offset="100%" stopColor={bot.avatarSecondary} />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0B0E18" stroke={bot.avatarAccent} strokeOpacity="0.45" strokeWidth="2" />
      <circle cx="32" cy="32" r="22" fill={`url(#${gradId})`} fillOpacity="0.18" />

      {bot.avatarMotif === 'pawn' && (
        <g fill={`url(#${gradId})`}>
          <circle cx="32" cy="21" r="7" />
          <path d="M24 30c0-2 3-3 8-3s8 1 8 3c0 2-3 4-3 6 0 4 5 8 7 11H20c2-3 7-7 7-11 0-2-3-4-3-6z" />
        </g>
      )}
      {bot.avatarMotif === 'knight' && (
        <path
          fill={`url(#${gradId})`}
          d="M42 47H21l2-7 6-5c-3 0-6 1-8-1-1-2 0-6 3-9l4-4-2-4 5 2 3-3 3 3c4 4 6 10 6 17l-1 11z"
        />
      )}
      {bot.avatarMotif === 'bishop' && (
        <g fill={`url(#${gradId})`}>
          <circle cx="32" cy="15" r="3" />
          <path d="M32 19c-6 5-9 11-7 17l-5 11h24l-5-11c2-6-1-12-7-17zm-3 8l6 6-2 2-6-6 2-2z" />
        </g>
      )}
      {bot.avatarMotif === 'rook' && (
        <path
          fill={`url(#${gradId})`}
          d="M20 18h5v5h4v-5h6v5h4v-5h5v10l-3 3v10l3 6H20l3-6V31l-3-3V18z"
        />
      )}
      {bot.avatarMotif === 'queen' && (
        <path
          fill={`url(#${gradId})`}
          d="M16 23l8 10 8-14 8 14 8-10-4 24H20l-4-24zm16-8a3 3 0 110 6 3 3 0 010-6z"
        />
      )}
      {bot.avatarMotif === 'king' && (
        <g fill={`url(#${gradId})`}>
          <path d="M30 12h4v4h4v4h-4v4h-4v-4h-4v-4h4v-4z" />
          <path d="M19 28c0-3 4-5 13-5s13 2 13 5l-3 19H22l-3-19z" />
        </g>
      )}
      {bot.avatarMotif === 'crown' && (
        <path
          fill={`url(#${gradId})`}
          d="M14 24l9 8 9-14 9 14 9-8-5 21H19l-5-21zm5 23h26v3H19v-3z"
        />
      )}
      {bot.avatarMotif === 'void' && (
        <g>
          <polygon
            points="32,12 49,22 49,42 32,52 15,42 15,22"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="3"
          />
          <polygon points="32,20 42,26 42,38 32,44 22,38 22,26" fill={`url(#${gradId})`} />
        </g>
      )}
    </svg>
  );
}
