import { useId } from 'react';
import type { Color, PieceType } from '../../../shared/chessRules';
import type { PieceSetId } from '../../types/chess';

export interface PieceSetMeta {
  id: PieceSetId;
  name: string;
  description: string;
}

export const PIECE_SET_LIST: PieceSetMeta[] = [
  { id: 'classic_staunton', name: 'Classic Staunton', description: 'Timeless tournament silhouette' },
  { id: 'modern', name: 'Modern', description: 'Crisp architectural bevel geometry' },
  { id: 'minimal', name: 'Minimal', description: 'Pure flat geometric emblems' },
  { id: 'wooden', name: 'Wooden', description: 'Carved boxwood & rosewood finish' },
  { id: 'glass', name: 'Glass', description: 'Crystal ice & obsidian specular' },
  { id: 'metallic', name: 'Metallic', description: 'Brushed chrome & dark titanium' },
  { id: 'three_d', name: '3D-Style', description: 'Volumetric sculpted elevation' },
  { id: 'artistic', name: 'Artistic Royal', description: 'Ornate Void filigree & crowns' },
];

interface Props {
  color: Color;
  type: PieceType;
  pieceSet?: PieceSetId;
  className?: string;
}

export function ChessPieceSvg({
  color,
  type,
  pieceSet = 'classic_staunton',
  className = 'w-[80%] h-[80%]',
}: Props) {
  const uid = useId().replace(/:/g, '');

  const isW = color === 'w';

  // Palette & SVG defs per piece set
  const palette = (() => {
    switch (pieceSet) {
      case 'wooden':
        return {
          fill: `url(#wood_${uid})`,
          stroke: isW ? '#5C3A1E' : '#1A0E06',
          detail: isW ? '#85532A' : '#B98E62',
          strokeW: 1.55,
          gradStops: isW
            ? ['#F7E1BC', '#D9AE73', '#B8844A']
            : ['#6B3E22', '#422312', '#261308'],
          shadow: 'drop-shadow(0 2px 3px rgba(0,0,0,0.45))',
        };
      case 'glass':
        return {
          fill: `url(#glass_${uid})`,
          stroke: isW ? '#FFFFFF' : '#7DD3FC',
          detail: isW ? '#E0F2FE' : '#38BDF8',
          strokeW: 1.45,
          gradStops: isW
            ? ['rgba(255,255,255,0.94)', 'rgba(203,234,255,0.72)', 'rgba(148,197,232,0.85)']
            : ['rgba(51,65,85,0.9)', 'rgba(15,23,42,0.86)', 'rgba(30,58,95,0.92)'],
          shadow: isW
            ? 'drop-shadow(0 2px 5px rgba(56,189,248,0.28))'
            : 'drop-shadow(0 2px 5px rgba(2,6,23,0.65))',
        };
      case 'metallic':
        return {
          fill: `url(#metal_${uid})`,
          stroke: isW ? '#334155' : '#94A3B8',
          detail: isW ? '#475569' : '#CBD5E1',
          strokeW: 1.5,
          gradStops: isW
            ? ['#FFFFFF', '#CBD5E1', '#94A3B8']
            : ['#475569', '#1E293B', '#0F172A'],
          shadow: 'drop-shadow(0 3px 3px rgba(0,0,0,0.5))',
        };
      case 'three_d':
        return {
          fill: `url(#td_${uid})`,
          stroke: isW ? '#1E293B' : '#94A3B8',
          detail: isW ? '#475569' : '#CBD5E1',
          strokeW: 1.45,
          gradStops: isW
            ? ['#FFFFFF', '#E2E8F0', '#94A3B8']
            : ['#4B5563', '#1F2937', '#090D16'],
          shadow: 'drop-shadow(0 5px 4px rgba(0,0,0,0.62))',
        };
      case 'modern':
        return {
          fill: isW ? '#F1F5F9' : '#18181B',
          stroke: isW ? '#1E293B' : '#A78BFA',
          detail: isW ? '#4F46E5' : '#C4B5FD',
          strokeW: 1.55,
          gradStops: isW ? ['#F8FAFC', '#E2E8F0', '#CBD5E1'] : ['#27272A', '#18181B', '#09090B'],
          shadow: 'drop-shadow(0 2px 2px rgba(0,0,0,0.35))',
        };
      case 'minimal':
        return {
          fill: isW ? '#FFFFFF' : '#14161F',
          stroke: isW ? '#0F172A' : '#E2E8F0',
          detail: isW ? '#334155' : '#94A3B8',
          strokeW: 1.8,
          gradStops: isW ? ['#FFFFFF', '#FFFFFF', '#FFFFFF'] : ['#14161F', '#14161F', '#14161F'],
          shadow: 'none',
        };
      case 'artistic':
        return {
          fill: `url(#art_${uid})`,
          stroke: isW ? '#3B2860' : '#C4B5FD',
          detail: isW ? '#7C3AED' : '#A78BFA',
          strokeW: 1.45,
          gradStops: isW
            ? ['#FFFBEB', '#EDE9FE', '#C4B5FD']
            : ['#312E81', '#1E1B4B', '#0F0D24'],
          shadow: 'drop-shadow(0 3px 5px rgba(76,29,149,0.45))',
        };
      case 'classic_staunton':
      default:
        return {
          fill: isW ? '#F8FAFC' : '#111827',
          stroke: isW ? '#1E293B' : '#CBD5E1',
          detail: isW ? '#334155' : '#94A3B8',
          strokeW: 1.65,
          gradStops: isW ? ['#F8FAFC', '#F8FAFC', '#E2E8F0'] : ['#1F2937', '#111827', '#030712'],
          shadow: 'drop-shadow(0 2px 2px rgba(0,0,0,0.32))',
        };
    }
  })();

  const gradId =
    pieceSet === 'wooden'
      ? `wood_${uid}`
      : pieceSet === 'glass'
        ? `glass_${uid}`
        : pieceSet === 'metallic'
          ? `metal_${uid}`
          : pieceSet === 'three_d'
            ? `td_${uid}`
            : pieceSet === 'artistic'
              ? `art_${uid}`
              : null;

  // Minimal geometric icon shapes
  if (pieceSet === 'minimal') {
    return (
      <svg viewBox="0 0 45 45" className={className} style={{ filter: palette.shadow }} aria-hidden="true">
        {type === 'p' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW}>
            <circle cx="22.5" cy="14" r="5.5" />
            <path d="M14 37 L18 22 H27 L31 37 Z" strokeLinejoin="round" />
          </g>
        )}
        {type === 'r' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <path d="M12 10 H17 V14 H20 V10 H25 V14 H28 V10 H33 V18 L30 21 V32 L34 37 H11 L15 32 V21 L12 18 Z" />
          </g>
        )}
        {type === 'n' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <path d="M13 37 L16 25 L10 21 L18 10 L27 9 L33 18 L31 37 Z" />
            <circle cx="19" cy="15" r="1.4" fill={palette.stroke} stroke="none" />
          </g>
        )}
        {type === 'b' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <circle cx="22.5" cy="8.5" r="2.3" />
            <path d="M22.5 11.5 C16 17 15 24 17 29 L13 37 H32 L28 29 C30 24 29 17 22.5 11.5 Z" />
            <line x1="19" y1="21" x2="26" y2="21" />
          </g>
        )}
        {type === 'q' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <polygon points="9,14 16,23 22.5,10 29,23 36,14 32,37 13,37" />
            <circle cx="22.5" cy="8.5" r="2" />
          </g>
        )}
        {type === 'k' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <path d="M22.5 6 V13 M19 9.5 H26" />
            <path d="M12 17 H33 L30 37 H15 Z" />
          </g>
        )}
      </svg>
    );
  }

  // Modern architectural geometry
  if (pieceSet === 'modern') {
    return (
      <svg viewBox="0 0 45 45" className={className} style={{ filter: palette.shadow }} aria-hidden="true">
        {type === 'p' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <circle cx="22.5" cy="12.5" r="4.8" />
            <path d="M16.5 19.5 H28.5 L32 34 H13 Z" />
            <rect x="11" y="34.5" width="23" height="4" rx="2" />
          </g>
        )}
        {type === 'r' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <path d="M12 9 H16 V13 H20.5 V9 H24.5 V13 H29 V9 H33 V17 H12 Z" />
            <rect x="14.5" y="17" width="16" height="17" rx="1.5" />
            <rect x="10.5" y="34" width="24" height="4.5" rx="2" />
          </g>
        )}
        {type === 'n' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <path d="M14 34 L17 23 L10 19 L17 10 L24 8 L33 16 L31 34 Z" />
            <rect x="10.5" y="34" width="24" height="4.5" rx="2" />
            <path d="M24 14 L27 18" stroke={palette.detail} />
          </g>
        )}
        {type === 'b' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <circle cx="22.5" cy="8.2" r="2.2" />
            <path d="M22.5 11 L30 22 L27 34 H18 L15 22 Z" />
            <rect x="10.5" y="34" width="24" height="4.5" rx="2" />
            <path d="M20 19 L25 24" stroke={palette.detail} />
          </g>
        )}
        {type === 'q' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <polygon points="8,14 15,24 22.5,9 30,24 37,14 32,34 13,34" />
            <rect x="10.5" y="34" width="24" height="4.5" rx="2" />
            <circle cx="22.5" cy="7.5" r="2" fill={palette.detail} stroke="none" />
          </g>
        )}
        {type === 'k' && (
          <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinejoin="round">
            <path d="M22.5 6 V14 M18.5 10 H26.5" strokeWidth="2.1" />
            <polygon points="11,17 22.5,14 34,17 31,34 14,34" />
            <rect x="10.5" y="34" width="24" height="4.5" rx="2" />
          </g>
        )}
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 45 45" className={className} style={{ filter: palette.shadow }} aria-hidden="true">
      {gradId && (
        <defs>
          <linearGradient id={gradId} x1="0.15" y1="0.05" x2="0.85" y2="0.95">
            <stop offset="0%" stopColor={palette.gradStops[0]} />
            <stop offset="52%" stopColor={palette.gradStops[1]} />
            <stop offset="100%" stopColor={palette.gradStops[2]} />
          </linearGradient>
        </defs>
      )}

      {/* Optional 3D pedestal base shadow */}
      {pieceSet === 'three_d' && (
        <ellipse cx="22.5" cy="39.5" rx="13.5" ry="3.2" fill="rgba(0,0,0,0.35)" />
      )}

      {type === 'p' && (
        <g>
          <path
            d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
            fill={palette.fill}
            stroke={palette.stroke}
            strokeWidth={palette.strokeW}
            strokeLinecap="round"
          />
          {pieceSet === 'artistic' && (
            <circle cx="22.5" cy="13" r="1.5" fill={palette.detail} />
          )}
        </g>
      )}
      {type === 'r' && (
        <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
          <path d="M34 14l-3 3H14l-3-3" />
          <path d="M31 17v12.5H14V17" />
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
          <path d="M11 14h23" fill="none" stroke={palette.detail} strokeWidth="1.15" />
          {pieceSet === 'artistic' && (
            <path d="M17 20v6M22.5 20v6M28 20v6" fill="none" stroke={palette.detail} strokeWidth="1.2" />
          )}
        </g>
      )}
      {type === 'n' && (
        <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
          <circle cx="15" cy="15.5" r="1.2" fill={palette.detail} stroke="none" />
          {pieceSet === 'artistic' && (
            <path d="M26 14c4 3 6 9 6 19" fill="none" stroke={palette.detail} strokeWidth="1.2" />
          )}
        </g>
      )}
      {type === 'b' && (
        <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          <circle cx="22.5" cy="8" r="2.3" />
          <path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke={palette.detail} strokeWidth="1.4" />
        </g>
      )}
      {type === 'q' && (
        <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="6" cy="12" r="2.2" />
          <circle cx="14" cy="9" r="2.2" />
          <circle cx="22.5" cy="8" r="2.2" />
          <circle cx="31" cy="9" r="2.2" />
          <circle cx="39" cy="12" r="2.2" />
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12z" />
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
          {pieceSet === 'artistic' && (
            <circle cx="22.5" cy="21" r="2.1" fill={palette.detail} stroke="none" />
          )}
        </g>
      )}
      {type === 'k' && (
        <g fill={palette.fill} stroke={palette.stroke} strokeWidth={palette.strokeW} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 11.63V6M20 8h5" fill="none" stroke={palette.stroke} strokeWidth="2" />
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          <path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" fill="none" stroke={palette.detail} strokeWidth="1.3" />
          {pieceSet === 'artistic' && (
            <circle cx="22.5" cy="21" r="1.8" fill={palette.detail} stroke="none" />
          )}
        </g>
      )}
    </svg>
  );
}
