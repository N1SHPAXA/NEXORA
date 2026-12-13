import {
  detectUniversalDomBoards,
  observeUniversalDomBoards,
} from '../engine/universalBoardVision';
import type { BrawlBoardContext, DetectedBoardInfo } from '../types/brawl';

export function evaluateFairPlayLock(context: BrawlBoardContext): {
  isLivePvpLocked: boolean;
  fairPlayReason: string | null;
} {
  if (context === 'pvp_live') {
    return {
      isLivePvpLocked: true,
      fairPlayReason:
        'Live PvP match detected. Live board overlays and move hints are paused under Fair-Play policy.',
    };
  }
  return {
    isLivePvpLocked: false,
    fairPlayReason: null,
  };
}

export function scanDomBoards(preferredBoardId?: string | null): DetectedBoardInfo[] {
  return detectUniversalDomBoards(preferredBoardId);
}

export function observeDomBoards(onChange: () => void): () => void {
  return observeUniversalDomBoards(onChange);
}

export interface ImportedArchiveGame {
  id: string;
  platform: 'lichess' | 'chesscom';
  white: string;
  black: string;
  result: string;
  pgn: string;
  dateLabel: string;
}

export async function fetchLichessRecentGames(username: string): Promise<ImportedArchiveGame[]> {
  const clean = username.trim();
  if (!/^[a-zA-Z0-9_-]{2,30}$/.test(clean)) {
    throw new Error('Enter a valid Lichess username.');
  }
  const resp = await fetch(
    `https://lichess.org/api/games/user/${encodeURIComponent(clean)}?max=8&pgnInJson=true&clocks=false`,
    { headers: { Accept: 'application/x-ndjson' } }
  );
  if (!resp.ok) {
    throw new Error(`Lichess returned ${resp.status}. Verify the username is public.`);
  }
  const text = await resp.text();
  const games: ImportedArchiveGame[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as {
        id?: string;
        pgn?: string;
        createdAt?: number;
        winner?: 'white' | 'black';
        players?: {
          white?: { user?: { name?: string }; aiLevel?: number };
          black?: { user?: { name?: string }; aiLevel?: number };
        };
      };
      if (!obj.pgn) continue;
      const wName =
        obj.players?.white?.user?.name ||
        (obj.players?.white?.aiLevel ? `Stockfish Lv.${obj.players.white.aiLevel}` : 'White');
      const bName =
        obj.players?.black?.user?.name ||
        (obj.players?.black?.aiLevel ? `Stockfish Lv.${obj.players.black.aiLevel}` : 'Black');
      games.push({
        id: obj.id || `li_${games.length}`,
        platform: 'lichess',
        white: wName,
        black: bName,
        result: obj.winner === 'white' ? '1-0' : obj.winner === 'black' ? '0-1' : '1/2-1/2',
        pgn: obj.pgn,
        dateLabel: obj.createdAt ? new Date(obj.createdAt).toISOString().slice(0, 10) : '',
      });
    } catch {
      // skip malformed ndjson row
    }
  }
  return games;
}

export async function fetchChessComRecentGames(username: string): Promise<ImportedArchiveGame[]> {
  const clean = username.trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,30}$/.test(clean)) {
    throw new Error('Enter a valid Chess.com username.');
  }
  const archivesResp = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`
  );
  if (!archivesResp.ok) {
    throw new Error(`Chess.com returned ${archivesResp.status}. Verify the username exists.`);
  }
  const archivesData = (await archivesResp.json()) as { archives?: string[] };
  const latestUrl = archivesData.archives?.[archivesData.archives.length - 1];
  if (!latestUrl) return [];

  const gamesResp = await fetch(latestUrl);
  if (!gamesResp.ok) {
    throw new Error('Could not fetch Chess.com monthly archive.');
  }
  const gamesData = (await gamesResp.json()) as {
    games?: Array<{
      url?: string;
      pgn?: string;
      end_time?: number;
      white?: { username?: string; result?: string };
      black?: { username?: string; result?: string };
    }>;
  };
  const recent = (gamesData.games || []).slice(-8).reverse();
  return recent
    .filter((g) => Boolean(g.pgn))
    .map((g, idx) => ({
      id: g.url || `cc_${idx}`,
      platform: 'chesscom',
      white: g.white?.username || 'White',
      black: g.black?.username || 'Black',
      result: g.white?.result === 'win' ? '1-0' : g.black?.result === 'win' ? '0-1' : '1/2-1/2',
      pgn: g.pgn!,
      dateLabel: g.end_time ? new Date(g.end_time * 1000).toISOString().slice(0, 10) : '',
    }));
}
