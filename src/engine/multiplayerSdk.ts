import type { GameRecord } from '../types';

export interface GameMultiplayerCapabilities {
  supported: boolean;
  mode: 'pvp' | 'duel' | 'solo';
  label: string;
  description: string;
}

const DIRECT_PVP_SLUGS = new Set(['nexus-chess', 'nexus-ping-pong']);
const SOLO_ONLY_SLUGS = new Set(['truck-simulator', 'car-parking-master']);

export function getGameMultiplayerInfo(game: Pick<GameRecord, 'slug' | 'blueprint'>): GameMultiplayerCapabilities {
  if (DIRECT_PVP_SLUGS.has(game.slug)) {
    return {
      supported: true,
      mode: 'pvp',
      label: '1v1 Live PvP',
      description: 'Head-to-head real-time match with synchronized moves, timers, and ELO rating.',
    };
  }
  if (SOLO_ONLY_SLUGS.has(game.slug)) {
    return {
      supported: false,
      mode: 'solo',
      label: 'Single-Player Sim',
      description: 'Built as an authentic single-player driving & precision simulation.',
    };
  }
  return {
    supported: true,
    mode: 'duel',
    label: 'Shared-Seed Arena Duel',
    description:
      'Both players compete on the exact same seeded layout with real-time score & progress sync.',
  };
}

/**
 * Mulberry32 deterministic PRNG so both players in a multiplayer room
 * receive identical tiles, mazes, decks, obstacles, and spawn sequences.
 */
export function createSeededRng(seed: number): () => number {
  let t = (Math.floor(seed) >>> 0) || 1;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const arr = [...items];
  const rng = createSeededRng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}
