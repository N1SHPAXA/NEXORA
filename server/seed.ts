import { db } from './db.ts';
import { hashPassword } from './security.ts';

interface OfficialSeedGame {
  id: string;
  slug: string;
  title: string;
  description: string;
  instructions: string;
  controls_hint: string;
  category: 'Strategy';
  thumbnail_url: string;
  is_featured: number;
  featured_rank: number;
}

export const CHESS_VOID_GAME_ID = 'game_chess_void';
export const CHESS_VOID_SLUG = 'chess-void';

export const OFFICIAL_GAMES: OfficialSeedGame[] = [
  {
    id: CHESS_VOID_GAME_ID,
    slug: CHESS_VOID_SLUG,
    title: 'CHESS VOID',
    description:
      'Flagship competitive chess destination on NEXORA featuring Stockfish-powered bots (400–3200 Elo), server-validated online play, private rooms, full board & piece customization, game analysis, daily puzzles, and opening explorer.',
    instructions:
      'Select a piece to view legal moves. Play rated Bullet, Blitz, Rapid, or Classical online, challenge 26 calibrated AI personalities, solve tactical puzzles, or customize every detail of your board.',
    controls_hint: 'Click or tap piece, then click destination square',
    category: 'Strategy',
    thumbnail_url: '/src/assets/images/chess_void_arena_1796919586858.jpg',
    is_featured: 1,
    featured_rank: 1,
  },
];

export function seedDatabase() {
  const now = new Date().toISOString();

  const existingDev = db.prepare('SELECT id FROM users WHERE id = ?').get('usr_nexus_dev');

  if (!existingDev) {
    const devPass = hashPassword(`NexusDev_${Date.now()}_${Math.random()}`);
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, bio, credits, creator_earnings, avatar_config, privacy_level, chat_filter, age_mode, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '{}', 'public', 'strict', '13plus', ?)`
    ).run(
      'usr_nexus_dev',
      'NEXORA_Team',
      'team@nexus-arcade.internal',
      devPass,
      'Official NEXORA Development Team — creators of CHESS VOID.',
      10000,
      0,
      now
    );
  } else {
    db.prepare('UPDATE users SET bio = ? WHERE id = ?').run(
      'Official NEXORA Development Team — creators of CHESS VOID.',
      'usr_nexus_dev'
    );
  }

  const chessVoid = OFFICIAL_GAMES[0];
  const existingVoid = db
    .prepare('SELECT id, plays_count, likes_count FROM games WHERE id = ? OR slug = ?')
    .get(chessVoid.id, chessVoid.slug) as { id: string; plays_count: number; likes_count: number } | undefined;

  const legacyChess = db
    .prepare('SELECT id, plays_count, likes_count FROM games WHERE id = ? OR slug = ?')
    .get('game_nexus_chess', 'nexus-chess') as { id: string; plays_count: number; likes_count: number } | undefined;

  if (!existingVoid) {
    db.prepare(
      `INSERT INTO games (
         id, slug, creator_id, creator_name, title, description, instructions, controls_hint,
         category, thumbnail_url, blueprint_json, is_official, is_featured, featured_rank,
         is_published, plays_count, likes_count, created_at, updated_at
       ) VALUES (?, ?, 'usr_nexus_dev', 'NEXORA Team', ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, 1, ?, ?, ?, ?)`
    ).run(
      chessVoid.id,
      chessVoid.slug,
      chessVoid.title,
      chessVoid.description,
      chessVoid.instructions,
      chessVoid.controls_hint,
      chessVoid.category,
      chessVoid.thumbnail_url,
      chessVoid.is_featured,
      chessVoid.featured_rank,
      legacyChess?.plays_count ?? 0,
      legacyChess?.likes_count ?? 0,
      now,
      now
    );
  } else {
    db.prepare(
      `UPDATE games SET
         slug = ?, title = ?, description = ?, instructions = ?, controls_hint = ?,
         category = ?, thumbnail_url = ?, is_official = 1, is_featured = ?,
         featured_rank = ?, is_published = 1, updated_at = ?
       WHERE id = ?`
    ).run(
      chessVoid.slug,
      chessVoid.title,
      chessVoid.description,
      chessVoid.instructions,
      chessVoid.controls_hint,
      chessVoid.category,
      chessVoid.thumbnail_url,
      chessVoid.is_featured,
      chessVoid.featured_rank,
      now,
      existingVoid.id
    );
  }

  // Migrate any legacy NEXORA Chess user records cleanly to CHESS VOID before removing old games
  if (legacyChess && legacyChess.id !== chessVoid.id) {
    try {
      db.prepare('INSERT OR IGNORE INTO recent_plays (user_id, game_id, last_played_at) SELECT user_id, ?, last_played_at FROM recent_plays WHERE game_id = ?').run(chessVoid.id, legacyChess.id);
      db.prepare('INSERT OR IGNORE INTO game_favorites (user_id, game_id, created_at) SELECT user_id, ?, created_at FROM game_favorites WHERE game_id = ?').run(chessVoid.id, legacyChess.id);
      db.prepare('INSERT OR IGNORE INTO game_scores (user_id, game_id, score, best_time_ms, updated_at) SELECT user_id, ?, score, best_time_ms, updated_at FROM game_scores WHERE game_id = ?').run(chessVoid.id, legacyChess.id);
    } catch {
      // ignore migration conflicts
    }
  }

  // Remove ALL non-CHESS VOID games from the arcade catalog while preserving all user accounts, wallets, and friends
  db.prepare('DELETE FROM games WHERE id != ?').run(chessVoid.id);
}
