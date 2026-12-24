import type { BotDifficultyTier, BotPlayStyle } from '../src/types/chess';
import type { BrawlPersonality } from '../src/types/brawl';

export interface OfficialChessBotSpec {
  id: string;
  name: string;
  title?: string;
  rating: number;
  tier: BotDifficultyTier;
  style: BotPlayStyle;
  isFinalBoss?: boolean;
  isInfinit?: boolean;
  isUnrated?: boolean;
  skillLevel: number;
  limitStrengthElo: number;
  moveTimeMs: number;
  maxDepth: number;
  blunderRate: number;
  contempt: number;
}

export const OFFICIAL_NEXUS_BOT_SPECS: OfficialChessBotSpec[] = [
  { id: 'bot_rookie_400', name: 'THE ROOKIE', title: 'Lv.1', rating: 400, tier: 'Beginner', style: 'Casual', skillLevel: 0, limitStrengthElo: 1320, moveTimeMs: 120, maxDepth: 1, blunderRate: 0.45, contempt: 0 },
  { id: 'bot_brie_520', name: 'Brie Spark', rating: 520, tier: 'Beginner', style: 'Aggressive', skillLevel: 0, limitStrengthElo: 1320, moveTimeMs: 140, maxDepth: 1, blunderRate: 0.38, contempt: 10 },
  { id: 'bot_milo_620', name: 'Milo Drift', rating: 620, tier: 'Beginner', style: 'Tactical', skillLevel: 1, limitStrengthElo: 1320, moveTimeMs: 150, maxDepth: 2, blunderRate: 0.31, contempt: 15 },
  { id: 'bot_tara_700', name: 'Tara Bloom', rating: 700, tier: 'Beginner', style: 'Solid', skillLevel: 1, limitStrengthElo: 1320, moveTimeMs: 165, maxDepth: 2, blunderRate: 0.25, contempt: 0 },
  { id: 'bot_oscar_800', name: 'Oscar Shield', rating: 800, tier: 'Casual', style: 'Solid', skillLevel: 2, limitStrengthElo: 1320, moveTimeMs: 185, maxDepth: 2, blunderRate: 0.2, contempt: 5 },
  { id: 'bot_nyx_900', name: 'Nyx Ember', rating: 900, tier: 'Casual', style: 'Gambiteer', skillLevel: 2, limitStrengthElo: 1320, moveTimeMs: 200, maxDepth: 3, blunderRate: 0.16, contempt: 20 },
  { id: 'bot_knox_1000', name: 'Knox Bastion', rating: 1000, tier: 'Casual', style: 'Positional', skillLevel: 3, limitStrengthElo: 1320, moveTimeMs: 220, maxDepth: 3, blunderRate: 0.12, contempt: 0 },
  { id: 'bot_tactician_1150', name: 'THE TACTICIAN', rating: 1150, tier: 'Intermediate', style: 'Tactical', skillLevel: 4, limitStrengthElo: 1320, moveTimeMs: 240, maxDepth: 4, blunderRate: 0.08, contempt: 15 },
  { id: 'bot_vera_1280', name: 'Vera Vale', rating: 1280, tier: 'Intermediate', style: 'Endgame Mastery', skillLevel: 5, limitStrengthElo: 1320, moveTimeMs: 255, maxDepth: 5, blunderRate: 0.03, contempt: -10 },
  { id: 'bot_ryder_1400', name: 'Ryder Storm', rating: 1400, tier: 'Intermediate', style: 'Aggressive', skillLevel: 6, limitStrengthElo: 1400, moveTimeMs: 280, maxDepth: 7, blunderRate: 0, contempt: 20 },
  { id: 'bot_iris_1520', name: 'Iris Solis', rating: 1520, tier: 'Advanced', style: 'Positional', skillLevel: 8, limitStrengthElo: 1520, moveTimeMs: 300, maxDepth: 8, blunderRate: 0, contempt: 0 },
  { id: 'bot_dante_1660', name: 'Dante Vex', rating: 1660, tier: 'Advanced', style: 'Gambiteer', skillLevel: 10, limitStrengthElo: 1660, moveTimeMs: 330, maxDepth: 9, blunderRate: 0, contempt: 25 },
  { id: 'bot_strategist_1800', name: 'THE STRATEGIST', rating: 1800, tier: 'Advanced', style: 'Solid', skillLevel: 12, limitStrengthElo: 1800, moveTimeMs: 360, maxDepth: 11, blunderRate: 0, contempt: 0 },
  { id: 'bot_hunter_1950', name: 'THE HUNTER', rating: 1950, tier: 'Expert', style: 'Aggressive', skillLevel: 13, limitStrengthElo: 1950, moveTimeMs: 390, maxDepth: 12, blunderRate: 0, contempt: 18 },
  { id: 'bot_orion_2060', name: 'Orion Flux', rating: 2060, tier: 'Expert', style: 'Hypermodern', skillLevel: 14, limitStrengthElo: 2060, moveTimeMs: 420, maxDepth: 12, blunderRate: 0, contempt: 10 },
  { id: 'bot_korsakov_2200', name: 'V. Korsakov', title: 'NM', rating: 2200, tier: 'Expert', style: 'Positional', skillLevel: 15, limitStrengthElo: 2200, moveTimeMs: 460, maxDepth: 13, blunderRate: 0, contempt: 5 },
  { id: 'bot_aria_2340', name: 'Aria Chen', title: 'FM', rating: 2340, tier: 'Master', style: 'Tactical', skillLevel: 16, limitStrengthElo: 2340, moveTimeMs: 500, maxDepth: 13, blunderRate: 0, contempt: 15 },
  { id: 'bot_viktor_2460', name: 'Viktor Novak', title: 'IM', rating: 2460, tier: 'Master', style: 'Aggressive', skillLevel: 17, limitStrengthElo: 2460, moveTimeMs: 540, maxDepth: 14, blunderRate: 0, contempt: 20 },
  { id: 'bot_elena_2600', name: 'Elena Vance', title: 'GM', rating: 2600, tier: 'Master', style: 'Endgame Mastery', skillLevel: 18, limitStrengthElo: 2600, moveTimeMs: 590, maxDepth: 14, blunderRate: 0, contempt: 5 },
  { id: 'bot_grandmaster_2760', name: 'THE GRANDMASTER', title: 'GM', rating: 2760, tier: 'Grandmaster', style: 'Solid', skillLevel: 19, limitStrengthElo: 2760, moveTimeMs: 680, maxDepth: 15, blunderRate: 0, contempt: 10 },
  { id: 'bot_chronos_2950', name: 'Chronos Engine', title: 'GM', rating: 2950, tier: 'Grandmaster', style: 'Tactical', skillLevel: 20, limitStrengthElo: 2950, moveTimeMs: 800, maxDepth: 16, blunderRate: 0, contempt: 15 },
  { id: 'bot_aegis_3120', name: 'Aegis Sentinel', title: 'ELITE', rating: 3120, tier: 'Elite', style: 'Solid', skillLevel: 20, limitStrengthElo: 3120, moveTimeMs: 920, maxDepth: 17, blunderRate: 0, contempt: 15 },
  { id: 'bot_nexus_prime_3200', name: 'NEXORA PRIME', title: 'VOID', rating: 3200, tier: 'Elite', style: 'Hypermodern', skillLevel: 20, limitStrengthElo: 3200, moveTimeMs: 1100, maxDepth: 18, blunderRate: 0, contempt: 20 },
  { id: 'bot_void_king_3500', name: 'THE VOID KING', title: 'FINAL BOSS', rating: 3500, tier: 'FINAL BOSS', style: 'Omniscient', isFinalBoss: true, skillLevel: 20, limitStrengthElo: 3500, moveTimeMs: 1650, maxDepth: 22, blunderRate: 0, contempt: 25 },
  { id: 'bot_infinit', name: '∞ INFINIT', title: 'ULTIMATE', rating: 0, tier: 'ULTIMATE', style: 'Omniscient', isInfinit: true, isUnrated: true, skillLevel: 20, limitStrengthElo: 3500, moveTimeMs: 3000, maxDepth: 0, blunderRate: 0, contempt: 0 },
];

export function getOfficialBotSpecById(id: string | null | undefined): OfficialChessBotSpec {
  if (id) {
    const found = OFFICIAL_NEXUS_BOT_SPECS.find((b) => b.id === id);
    if (found) return found;
  }
  return OFFICIAL_NEXUS_BOT_SPECS.find((b) => b.id === 'bot_strategist_1800')!;
}

export function mapBotStyleToPersonality(style: BotPlayStyle): BrawlPersonality {
  switch (style) {
    case 'Aggressive':
    case 'Gambiteer':
      return 'aggressive';
    case 'Tactical':
      return 'tactical';
    case 'Positional':
    case 'Hypermodern':
      return 'positional';
    case 'Solid':
      return 'defensive';
    case 'Endgame Mastery':
      return 'endgame_specialist';
    default:
      return 'balanced';
  }
}
