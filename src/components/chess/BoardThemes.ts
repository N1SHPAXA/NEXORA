import type { CSSProperties } from 'react';
import type { BoardBackgroundId, BoardThemeId, ChessCustomizationConfig } from '../../types/chess';

export interface BoardThemeDefinition {
  id: BoardThemeId;
  name: string;
  description: string;
  light: string;
  dark: string;
  lastLight: string;
  lastDark: string;
  selected: string;
  coordOnLight: string;
  coordOnDark: string;
  lightPattern?: string;
  darkPattern?: string;
  squareBorder?: string;
}

export const BOARD_THEME_LIST: BoardThemeDefinition[] = [
  {
    id: 'classic_brown',
    name: 'Classic Brown',
    description: 'Traditional tournament maple & walnut',
    light: '#F0D9B5',
    dark: '#B58863',
    lastLight: '#F7EC74',
    lastDark: '#DAC34B',
    selected: '#6B8E23',
    coordOnLight: '#8E623E',
    coordOnDark: '#F5E5C9',
  },
  {
    id: 'tournament_green',
    name: 'Tournament Green',
    description: 'Crisp competition green & cream',
    light: '#EEEED2',
    dark: '#769656',
    lastLight: '#F6F669',
    lastDark: '#BACA2B',
    selected: '#4F772D',
    coordOnLight: '#5E7C40',
    coordOnDark: '#F2F4DC',
  },
  {
    id: 'ocean_blue',
    name: 'Ocean Blue',
    description: 'Cool maritime slate & sea blue',
    light: '#E2ECF4',
    dark: '#4D7FA8',
    lastLight: '#CFE7A6',
    lastDark: '#679F90',
    selected: '#2563EB',
    coordOnLight: '#366084',
    coordOnDark: '#E6F1FA',
  },
  {
    id: 'purple_void',
    name: 'Purple Void',
    description: 'Signature obsidian & royal amethyst',
    light: '#E3DCF4',
    dark: '#5E4299',
    lastLight: '#C9B3FF',
    lastDark: '#8258D6',
    selected: '#7C3AED',
    coordOnLight: '#49317A',
    coordOnDark: '#EFE9FF',
  },
  {
    id: 'midnight_black',
    name: 'Midnight Black',
    description: 'Stealth dark charcoal & graphite',
    light: '#5A6270',
    dark: '#222630',
    lastLight: '#7D7648',
    lastDark: '#4D4B2B',
    selected: '#4F46E5',
    coordOnLight: '#E2E8F0',
    coordOnDark: '#94A3B8',
  },
  {
    id: 'marble',
    name: 'Marble',
    description: 'Carrara veined stone & Nero Marquina',
    light: '#EDE9E1',
    dark: '#3D444E',
    lastLight: '#DFD99D',
    lastDark: '#706E4B',
    selected: '#6366F1',
    coordOnLight: '#4B5563',
    coordOnDark: '#E5E7EB',
    lightPattern:
      'linear-gradient(135deg, rgba(255,255,255,0.45) 0%, rgba(203,213,225,0.22) 38%, rgba(255,255,255,0.5) 60%, rgba(148,163,184,0.24) 100%)',
    darkPattern:
      'linear-gradient(125deg, rgba(255,255,255,0.10) 0%, rgba(15,23,42,0.22) 42%, rgba(255,255,255,0.12) 66%, rgba(2,6,23,0.28) 100%)',
  },
  {
    id: 'wooden',
    name: 'Wooden',
    description: 'Grained oak & rich rosewood inlay',
    light: '#DFBC8C',
    dark: '#7A4728',
    lastLight: '#E8D570',
    lastDark: '#A98331',
    selected: '#B45309',
    coordOnLight: '#5C3317',
    coordOnDark: '#F2DCC0',
    lightPattern:
      'repeating-linear-gradient(12deg, rgba(120,68,30,0.06) 0px, rgba(120,68,30,0.06) 2px, transparent 2px, transparent 8px)',
    darkPattern:
      'repeating-linear-gradient(12deg, rgba(25,10,4,0.16) 0px, rgba(25,10,4,0.16) 2px, transparent 2px, transparent 7px)',
  },
  {
    id: 'glass',
    name: 'Glass',
    description: 'Frosted crystal ice & smoked sapphire',
    light: '#B9D6EC',
    dark: '#263854',
    lastLight: '#9DE4E8',
    lastDark: '#3A7088',
    selected: '#38BDF8',
    coordOnLight: '#1E293B',
    coordOnDark: '#BAE6FD',
    lightPattern:
      'linear-gradient(145deg, rgba(255,255,255,0.46) 0%, rgba(255,255,255,0.08) 55%, rgba(186,230,253,0.25) 100%)',
    darkPattern:
      'linear-gradient(145deg, rgba(255,255,255,0.14) 0%, rgba(15,23,42,0.2) 60%, rgba(56,189,248,0.12) 100%)',
    squareBorder: 'inset 0 0 0 1px rgba(255,255,255,0.14)',
  },
  {
    id: 'metallic',
    name: 'Metallic',
    description: 'Brushed titanium & anodized gunmetal',
    light: '#BFC7D1',
    dark: '#38404C',
    lastLight: '#D8CE89',
    lastDark: '#6C6944',
    selected: '#818CF8',
    coordOnLight: '#1E293B',
    coordOnDark: '#E2E8F0',
    lightPattern:
      'linear-gradient(90deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.05) 48%, rgba(255,255,255,0.28) 100%)',
    darkPattern:
      'linear-gradient(90deg, rgba(255,255,255,0.08) 0%, rgba(15,23,42,0.2) 50%, rgba(255,255,255,0.12) 100%)',
  },
  {
    id: 'minimal_white',
    name: 'Minimal White',
    description: 'Clean editorial alabaster & mist grey',
    light: '#FAFAFA',
    dark: '#D1D5DF',
    lastLight: '#FEF08A',
    lastDark: '#D9CC6C',
    selected: '#6366F1',
    coordOnLight: '#64748B',
    coordOnDark: '#334155',
  },
  {
    id: 'custom',
    name: 'Custom Colors',
    description: 'Your bespoke palette & highlight colors',
    light: '#E6DFCE',
    dark: '#6E52A8',
    lastLight: '#FACC15',
    lastDark: '#CA8A04',
    selected: '#7C3AED',
    coordOnLight: '#334155',
    coordOnDark: '#F8FAFC',
  },
];

export interface BoardBackgroundDefinition {
  id: BoardBackgroundId;
  name: string;
  frameBg: string;
  frameBorder: string;
  coordText: string;
}

export const BOARD_BACKGROUND_LIST: BoardBackgroundDefinition[] = [
  {
    id: 'void_obsidian',
    name: 'Void Obsidian',
    frameBg: 'linear-gradient(145deg, #101322 0%, #090B14 100%)',
    frameBorder: 'rgba(139, 92, 246, 0.3)',
    coordText: '#A5B4FC',
  },
  {
    id: 'midnight_slate',
    name: 'Midnight Slate',
    frameBg: 'linear-gradient(145deg, #1E293B 0%, #0F172A 100%)',
    frameBorder: 'rgba(148, 163, 184, 0.28)',
    coordText: '#CBD5E1',
  },
  {
    id: 'warm_mahogany',
    name: 'Warm Mahogany',
    frameBg: 'linear-gradient(145deg, #432314 0%, #261209 100%)',
    frameBorder: 'rgba(217, 119, 6, 0.35)',
    coordText: '#FDE68A',
  },
  {
    id: 'emerald_felt',
    name: 'Clubhouse Felt',
    frameBg: 'linear-gradient(145deg, #143624 0%, #091E14 100%)',
    frameBorder: 'rgba(52, 211, 153, 0.28)',
    coordText: '#A7F3D0',
  },
  {
    id: 'minimal_dark',
    name: 'Matte Onyx',
    frameBg: '#121316',
    frameBorder: 'rgba(255, 255, 255, 0.14)',
    coordText: '#9CA3AF',
  },
  {
    id: 'custom',
    name: 'Custom Frame',
    frameBg: '#0E101A',
    frameBorder: 'rgba(255, 255, 255, 0.18)',
    coordText: '#E2E8F0',
  },
];

function blendHex(baseHex: string, tintHex: string, ratio = 0.38): string {
  const cleanA = baseHex.replace('#', '');
  const cleanB = tintHex.replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(cleanA) || !/^[0-9A-Fa-f]{6}$/.test(cleanB)) return baseHex;
  const r1 = parseInt(cleanA.slice(0, 2), 16);
  const g1 = parseInt(cleanA.slice(2, 4), 16);
  const b1 = parseInt(cleanA.slice(4, 6), 16);
  const r2 = parseInt(cleanB.slice(0, 2), 16);
  const g2 = parseInt(cleanB.slice(2, 4), 16);
  const b2 = parseInt(cleanB.slice(4, 6), 16);
  const r = Math.round(r1 * (1 - ratio) + r2 * ratio);
  const g = Math.round(g1 * (1 - ratio) + g2 * ratio);
  const b = Math.round(b1 * (1 - ratio) + b2 * ratio);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function resolveBoardTheme(config: ChessCustomizationConfig): BoardThemeDefinition {
  const base = BOARD_THEME_LIST.find((t) => t.id === config.boardTheme) || BOARD_THEME_LIST[3];
  if (config.boardTheme !== 'custom') return base;
  return {
    ...base,
    light: config.customLightSquare || base.light,
    dark: config.customDarkSquare || base.dark,
    lastLight: blendHex(config.customLightSquare || base.light, config.customLastMoveColor || '#FACC15', 0.45),
    lastDark: blendHex(config.customDarkSquare || base.dark, config.customLastMoveColor || '#FACC15', 0.45),
    selected: config.customLastMoveColor || base.selected,
  };
}

export function resolveBoardFrameStyle(config: ChessCustomizationConfig): {
  style: CSSProperties;
  coordColor: string;
} {
  const def =
    BOARD_BACKGROUND_LIST.find((b) => b.id === config.boardBackground) || BOARD_BACKGROUND_LIST[0];
  if (config.boardBackground === 'custom') {
    return {
      style: {
        background: config.customBoardBgColor || '#0E101A',
        borderColor: 'rgba(255,255,255,0.18)',
      },
      coordColor: '#CBD5E1',
    };
  }
  return {
    style: {
      background: def.frameBg,
      borderColor: def.frameBorder,
    },
    coordColor: def.coordText,
  };
}
