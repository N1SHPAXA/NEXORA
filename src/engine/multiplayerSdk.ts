import type { GameRecord } from '../types';

export interface GameMultiplayerCapabilities {
  supported: boolean;
  mode: 'pvp' | 'duel' | 'solo';
  label: string;
  description: string;
}

const CHESS_SLUGS = new Set(['chess-void', 'nexus-chess']);

export function getGameMultiplayerInfo(game: Pick<GameRecord, 'slug'>): GameMultiplayerCapabilities {
  if (CHESS_SLUGS.has(game.slug)) {
    return {
      supported: true,
      mode: 'pvp',
      label: 'Server-Validated Chess',
      description: 'Real-time 1v1 chess with server-enforced legal moves, clocks, and rated matchmaking.',
    };
  }
  return {
    supported: true,
    mode: 'pvp',
    label: '1v1 Chess Match',
    description: 'Head-to-head real-time chess match.',
  };
}
