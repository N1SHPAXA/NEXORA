import { useState } from 'react';
import chessVoidHeroImg from '../assets/images/chess_void_arena_1796919586858.jpg';
import thumbChessImg from '../assets/images/thumb_nexus_chess_1796742905660.jpg';
import type { CustomGameBlueprint } from '../types';

export const CHESS_VOID_HERO_IMAGE = chessVoidHeroImg;
export const ARCADE_HERO_IMAGE = chessVoidHeroImg;

const ASSET_IMAGE_MAP: Record<string, string> = {
  '/src/assets/images/chess_void_arena_1796919586858.jpg': chessVoidHeroImg,
  '/src/assets/images/thumb_nexus_chess_1796742905660.jpg': thumbChessImg,
};

interface Props {
  thumbnailUrl: string;
  title: string;
  blueprint?: CustomGameBlueprint | null;
  className?: string;
}

export function GameThumbnail({ thumbnailUrl, title, className = '' }: Props) {
  const [imgFailed, setImgFailed] = useState(false);

  const mappedSrc =
    ASSET_IMAGE_MAP[thumbnailUrl] ||
    (thumbnailUrl.startsWith('/') || thumbnailUrl.startsWith('http') ? thumbnailUrl : chessVoidHeroImg);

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

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-violet-950 via-slate-950 to-indigo-950 flex items-center justify-center p-4 ${className}`}
    >
      <span className="font-display text-lg font-bold text-white text-center">{title}</span>
    </div>
  );
}
