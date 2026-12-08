import { useState } from 'react';
import heroBannerImg from '../assets/images/arcade_hero_nexus_1796742904433.jpg';
import thumbBasketballImg from '../assets/images/thumb_basketball_hoops_1796742907312.jpg';
import thumbCarRacingImg from '../assets/images/thumb_car_racing_1796742906928.jpg';
import thumbChessImg from '../assets/images/thumb_nexus_chess_1796742905660.jpg';
import thumbSpaceImg from '../assets/images/thumb_space_shooter_1796742905746.jpg';
import thumbTruckImg from '../assets/images/thumb_truck_simulator_1796742906293.jpg';
import type { BlueprintBgStyle, CustomGameBlueprint, CustomGameTemplate } from '../types';

export const ARCADE_HERO_IMAGE = heroBannerImg;

const ASSET_IMAGE_MAP: Record<string, string> = {
  '/src/assets/images/arcade_hero_nexus_1796742904433.jpg': heroBannerImg,
  '/src/assets/images/thumb_basketball_hoops_1796742907312.jpg': thumbBasketballImg,
  '/src/assets/images/thumb_car_racing_1796742906928.jpg': thumbCarRacingImg,
  '/src/assets/images/thumb_nexus_chess_1796742905660.jpg': thumbChessImg,
  '/src/assets/images/thumb_space_shooter_1796742905746.jpg': thumbSpaceImg,
  '/src/assets/images/thumb_truck_simulator_1796742906293.jpg': thumbTruckImg,
};

interface Props {
  thumbnailUrl: string;
  title: string;
  blueprint?: CustomGameBlueprint | null;
  className?: string;
}

const CUSTOM_BG: Record<BlueprintBgStyle, [string, string]> = {
  midnight: ['#090b1a', '#1e1b4b'],
  slate: ['#0f172a', '#334155'],
  forest: ['#052e16', '#065f46'],
  sunset: ['#4c0519', '#9a3412'],
  ocean: ['#082f49', '#0369a1'],
};

function renderCustomSvg(
  bgStyle: BlueprintBgStyle,
  template: CustomGameTemplate,
  themeColor: string,
  accentColor: string
) {
  const [c1, c2] = CUSTOM_BG[bgStyle] || CUSTOM_BG.midnight;
  return (
    <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
      <defs>
        <linearGradient id={`cbg_${bgStyle}_${template}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </linearGradient>
      </defs>
      <rect width="400" height="300" fill={`url(#cbg_${bgStyle}_${template})`} />
      <g opacity="0.16" stroke="#ffffff" strokeWidth="1">
        <path d="M0 75 H400 M0 150 H400 M0 225 H400 M100 0 V300 M200 0 V300 M300 0 V300" />
      </g>
      {template === 'dodge_arena' && (
        <g>
          <circle cx="195" cy="150" r="24" fill={themeColor} />
          <circle cx="105" cy="95" r="14" fill="#fb7185" />
          <circle cx="295" cy="110" r="14" fill="#fb7185" />
          <circle cx="280" cy="215" r="14" fill="#fb7185" />
          <circle cx="120" cy="220" r="11" fill={accentColor} />
        </g>
      )}
      {template === 'brick_breaker' && (
        <g>
          {[0, 1, 2, 3].map((c) => (
            <rect key={c} x={56 + c * 74} y="54" width="64" height="20" rx="5" fill={accentColor} />
          ))}
          {[0, 1, 2, 3].map((c) => (
            <rect key={c} x={56 + c * 74} y="84" width="64" height="20" rx="5" fill={themeColor} opacity="0.8" />
          ))}
          <circle cx="220" cy="175" r="11" fill="#ffffff" />
          <rect x="140" y="244" width="120" height="16" rx="8" fill={themeColor} />
        </g>
      )}
      {template === 'sky_runner' && (
        <g>
          <rect x="145" y="0" width="44" height="105" rx="4" fill={accentColor} />
          <rect x="145" y="185" width="44" height="115" rx="4" fill={accentColor} />
          <rect x="285" y="0" width="44" height="135" rx="4" fill={accentColor} opacity="0.85" />
          <rect x="285" y="215" width="44" height="85" rx="4" fill={accentColor} opacity="0.85" />
          <circle cx="88" cy="145" r="20" fill={themeColor} />
        </g>
      )}
      {template === 'space_wave' && (
        <g>
          <polygon points="200,210 176,256 224,256" fill={themeColor} />
          <rect x="197" y="160" width="6" height="22" rx="3" fill={accentColor} />
          <polygon points="120,95 102,65 138,65" fill="#fb7185" />
          <polygon points="200,75 182,45 218,45" fill="#fb7185" />
          <polygon points="280,95 262,65 298,65" fill="#fb7185" />
        </g>
      )}
    </svg>
  );
}

function renderOfficialSvg(key: string) {
  switch (key) {
    case 'svg:nexus-ping-pong':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <defs>
            <linearGradient id="pp_bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#082f49" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
          </defs>
          <rect width="400" height="300" fill="url(#pp_bg)" />
          <rect x="30" y="36" width="340" height="228" rx="14" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="3" />
          <line x1="200" y1="36" x2="200" y2="264" stroke="#e0f2fe" strokeWidth="3" strokeDasharray="10 8" opacity="0.7" />
          <rect x="52" y="95" width="16" height="90" rx="8" fill="#22d3ee" />
          <rect x="332" y="118" width="16" height="90" rx="8" fill="#fb7185" />
          <circle cx="238" cy="136" r="12" fill="#facc15" />
          <path d="M168 148 Q205 130 226 136" stroke="#fde047" strokeWidth="3" fill="none" strokeDasharray="5 5" />
        </svg>
      );
    case 'svg:stack-tower':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#17153b" />
          <rect x="110" y="236" width="180" height="28" rx="4" fill="#38bdf8" />
          <rect x="118" y="204" width="164" height="28" rx="4" fill="#22d3ee" />
          <rect x="126" y="172" width="148" height="28" rx="4" fill="#34d399" />
          <rect x="134" y="140" width="132" height="28" rx="4" fill="#a3e635" />
          <rect x="142" y="108" width="116" height="28" rx="4" fill="#facc15" />
          <rect x="174" y="68" width="116" height="26" rx="4" fill="#fb7185" />
          <line x1="200" y1="30" x2="200" y2="108" stroke="#ffffff" strokeWidth="2" strokeDasharray="4 4" opacity="0.35" />
        </svg>
      );
    case 'svg:game-2048':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#1e1b2e" />
          <rect x="85" y="35" width="230" height="230" rx="16" fill="#2d2640" />
          {[
            { x: 99, y: 49, c: '#eab308', t: '2048', tc: '#1e1b2e' },
            { x: 205, y: 49, c: '#f97316', t: '512', tc: '#fff' },
            { x: 99, y: 155, c: '#38bdf8', t: '128', tc: '#082f49' },
            { x: 205, y: 155, c: '#8b5cf6', t: '64', tc: '#fff' },
          ].map((tile, idx) => (
            <g key={idx}>
              <rect x={tile.x} y={tile.y} width="96" height="96" rx="12" fill={tile.c} />
              <text
                x={tile.x + 48}
                y={tile.y + 56}
                textAnchor="middle"
                fill={tile.tc}
                fontFamily="sans-serif"
                fontWeight="800"
                fontSize="26"
              >
                {tile.t}
              </text>
            </g>
          ))}
        </svg>
      );
    case 'svg:snake-arena':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#052e16" />
          <g opacity="0.16" stroke="#4ade80" strokeWidth="1">
            <path d="M0 60 H400 M0 120 H400 M0 180 H400 M0 240 H400 M80 0 V300 M160 0 V300 M240 0 V300 M320 0 V300" />
          </g>
          <path
            d="M80 210 H185 V130 H270"
            fill="none"
            stroke="#22c55e"
            strokeWidth="28"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="276" cy="130" r="16" fill="#4ade80" />
          <circle cx="282" cy="124" r="3" fill="#052e16" />
          <circle cx="282" cy="136" r="3" fill="#052e16" />
          <circle cx="326" cy="130" r="13" fill="#fb7185" />
          <circle cx="115" cy="95" r="10" fill="#facc15" />
        </svg>
      );
    case 'svg:flappy-challenge':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <defs>
            <linearGradient id="fl_sky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#38bdf8" />
            </linearGradient>
          </defs>
          <rect width="400" height="300" fill="url(#fl_sky)" />
          <rect x="220" y="0" width="54" height="95" fill="#16a34a" stroke="#14532d" strokeWidth="3" />
          <rect x="214" y="80" width="66" height="20" rx="4" fill="#22c55e" stroke="#14532d" strokeWidth="3" />
          <rect x="220" y="185" width="54" height="115" fill="#16a34a" stroke="#14532d" strokeWidth="3" />
          <rect x="214" y="185" width="66" height="20" rx="4" fill="#22c55e" stroke="#14532d" strokeWidth="3" />
          <circle cx="128" cy="138" r="22" fill="#facc15" stroke="#854d0e" strokeWidth="3" />
          <polygon points="148,136 168,142 148,148" fill="#f97316" />
          <circle cx="136" cy="131" r="4" fill="#0f172a" />
          <circle cx="247" cy="142" r="11" fill="#fde047" stroke="#ca8a04" strokeWidth="2" />
        </svg>
      );
    case 'svg:football-penalty':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#14532d" />
          <rect x="0" y="0" width="400" height="130" fill="#0f172a" />
          <rect x="70" y="55" width="260" height="115" fill="rgba(255,255,255,0.06)" stroke="#ffffff" strokeWidth="6" />
          <path d="M70 95 H330 M70 135 H330 M135 55 V170 M200 55 V170 M265 55 V170" stroke="#ffffff" strokeWidth="1" opacity="0.25" />
          <circle cx="205" cy="126" r="16" fill="#38bdf8" />
          <path d="M168 134 L242 134" stroke="#38bdf8" strokeWidth="10" strokeLinecap="round" />
          <circle cx="122" cy="232" r="20" fill="#ffffff" stroke="#0f172a" strokeWidth="3" />
          <path d="M128 214 Q112 140 112 88" stroke="#facc15" strokeWidth="4" fill="none" strokeDasharray="6 6" />
          <circle cx="112" cy="88" r="9" fill="#facc15" opacity="0.8" />
        </svg>
      );
    case 'svg:maze-escape':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#0f172a" />
          <g stroke="#38bdf8" strokeWidth="8" strokeLinecap="round" fill="none">
            <rect x="55" y="35" width="290" height="230" rx="8" />
            <path d="M55 95 H215 M120 95 V205 M190 150 H345 M265 35 V150 M265 205 V265" />
          </g>
          <circle cx="90" cy="65" r="14" fill="#22d3ee" />
          <circle cx="155" cy="175" r="11" fill="#facc15" />
          <rect x="296" y="216" width="32" height="32" rx="6" fill="#34d399" />
        </svg>
      );
    case 'svg:car-parking-master':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#1e293b" />
          <rect x="235" y="70" width="115" height="68" rx="8" fill="rgba(56,189,248,0.16)" stroke="#38bdf8" strokeWidth="3" strokeDasharray="8 6" />
          <text x="292" y="114" textAnchor="middle" fill="#bae6fd" fontSize="28" fontWeight="800" fontFamily="sans-serif">P</text>
          <rect x="235" y="165" width="115" height="62" rx="10" fill="#ef4444" />
          <rect x="75" y="170" width="110" height="56" rx="12" fill="#22d3ee" />
          <rect x="108" y="180" width="48" height="36" rx="6" fill="#0f172a" />
          <path d="M188 195 Q215 170 232 115" stroke="#34d399" strokeWidth="4" fill="none" strokeDasharray="6 6" />
        </svg>
      );
    case 'svg:memory-match':
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#1e1b4b" />
          <rect x="65" y="42" width="118" height="145" rx="14" fill="#312e81" stroke="#818cf8" strokeWidth="3" />
          <rect x="216" y="42" width="118" height="145" rx="14" fill="#0f172a" stroke="#22d3ee" strokeWidth="3" />
          <polygon points="275,78 286,104 314,104 291,120 300,147 275,131 250,147 259,120 236,104 264,104" fill="#facc15" />
          <rect x="140" y="116" width="118" height="145" rx="14" fill="#0f172a" stroke="#34d399" strokeWidth="3" />
          <polygon points="199,152 210,178 238,178 215,194 224,221 199,205 174,221 183,194 160,178 188,178" fill="#facc15" />
        </svg>
      );
    case 'svg:bubble-shooter':
    default:
      return (
        <svg viewBox="0 0 400 300" className="h-full w-full block" aria-hidden="true">
          <rect width="400" height="300" fill="#0f172a" />
          {[
            { cx: 88, cy: 58, c: '#ef4444' },
            { cx: 144, cy: 58, c: '#ef4444' },
            { cx: 200, cy: 58, c: '#38bdf8' },
            { cx: 256, cy: 58, c: '#22c55e' },
            { cx: 312, cy: 58, c: '#a855f7' },
            { cx: 116, cy: 106, c: '#facc15' },
            { cx: 172, cy: 106, c: '#38bdf8' },
            { cx: 228, cy: 106, c: '#38bdf8' },
            { cx: 284, cy: 106, c: '#22c55e' },
          ].map((b, i) => (
            <g key={i}>
              <circle cx={b.cx} cy={b.cy} r="24" fill={b.c} />
              <circle cx={b.cx - 7} cy={b.cy - 7} r="6" fill="rgba(255,255,255,0.4)" />
            </g>
          ))}
          <line x1="200" y1="255" x2="200" y2="145" stroke="#94a3b8" strokeWidth="3" strokeDasharray="6 6" />
          <circle cx="200" cy="255" r="22" fill="#38bdf8" />
        </svg>
      );
  }
}

export function GameThumbnail({ thumbnailUrl, title, blueprint, className = '' }: Props) {
  const [imgFailed, setImgFailed] = useState(false);

  const mappedSrc = ASSET_IMAGE_MAP[thumbnailUrl] || (thumbnailUrl.startsWith('/') || thumbnailUrl.startsWith('http') ? thumbnailUrl : null);

  if (mappedSrc && !imgFailed) {
    return (
      <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
        <img
          src={mappedSrc}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  if (thumbnailUrl.startsWith('custom:') || blueprint) {
    const [, bgRaw, tplRaw] = thumbnailUrl.split(':');
    const bg = (blueprint?.bgStyle || bgRaw || 'midnight') as BlueprintBgStyle;
    const tpl = (blueprint?.template || tplRaw || 'dodge_arena') as CustomGameTemplate;
    return (
      <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
        {renderCustomSvg(
          bg,
          tpl,
          blueprint?.themeColor || '#22d3ee',
          blueprint?.accentColor || '#a855f7'
        )}
      </div>
    );
  }

  if (thumbnailUrl.startsWith('svg:')) {
    return (
      <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
        {renderOfficialSvg(thumbnailUrl)}
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-indigo-900 via-slate-900 to-cyan-950 flex items-center justify-center p-4 ${className}`}
    >
      <span className="font-display text-lg font-bold text-white text-center">{title}</span>
    </div>
  );
}
