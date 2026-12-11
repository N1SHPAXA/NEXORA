import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(SERVER_DIR, '..', 'nexus.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    credits INTEGER NOT NULL DEFAULT 351,
    creator_earnings INTEGER NOT NULL DEFAULT 0,
    avatar_config TEXT NOT NULL DEFAULT '{}',
    privacy_level TEXT NOT NULL DEFAULT 'public',
    chat_filter TEXT NOT NULL DEFAULT 'strict',
    age_mode TEXT NOT NULL DEFAULT '13plus',
    firebase_uid TEXT,
    last_daily_bonus_at TEXT,
    activity_visibility TEXT NOT NULL DEFAULT 'friends',
    allow_invites INTEGER NOT NULL DEFAULT 1,
    skill_rating INTEGER NOT NULL DEFAULT 1000,
    branch_id TEXT NOT NULL DEFAULT 'nepexo',
    origin_platform TEXT NOT NULL DEFAULT 'nexus-arcade',
    nepexo_first_login_claimed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS recent_plays (
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    last_played_at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    tx_type TEXT NOT NULL,
    description TEXT NOT NULL,
    reference_id TEXT,
    balance_after INTEGER,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS trusted_firebase_projects (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL UNIQUE,
    auth_domain TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS linked_firebase_identities (
    project_id TEXT NOT NULL,
    firebase_uid TEXT NOT NULL,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, firebase_uid),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS nepexo_branch_claims (
    claim_key TEXT PRIMARY KEY,
    branch_id TEXT NOT NULL DEFAULT 'nepexo',
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    firebase_uid TEXT,
    first_platform TEXT NOT NULL DEFAULT 'nexus-arcade',
    reward_amount INTEGER NOT NULL DEFAULT 351,
    claimed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS external_platforms (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    branch_id TEXT NOT NULL DEFAULT 'nepexo',
    platform_name TEXT NOT NULL,
    platform_slug TEXT NOT NULL,
    platform_type TEXT NOT NULL DEFAULT 'web',
    allowed_origin TEXT NOT NULL DEFAULT '*',
    firebase_project_id TEXT,
    api_key_hash TEXT NOT NULL,
    api_key_prefix TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    total_transferred_nx INTEGER NOT NULL DEFAULT 0,
    last_synced_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS token_bridges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    branch_id TEXT NOT NULL DEFAULT 'nepexo',
    voucher_code TEXT NOT NULL UNIQUE,
    amount_nx INTEGER NOT NULL,
    source_platform TEXT NOT NULL DEFAULT 'nexus-arcade',
    target_platform TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    redeemed_by_user_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

// Safe incremental migrations for existing nexus.db
const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
const userColSet = new Set(userCols.map((c) => c.name));
const userMigrations: Array<[string, string]> = [
  ['firebase_uid', 'ALTER TABLE users ADD COLUMN firebase_uid TEXT'],
  ['last_daily_bonus_at', 'ALTER TABLE users ADD COLUMN last_daily_bonus_at TEXT'],
  ['activity_visibility', "ALTER TABLE users ADD COLUMN activity_visibility TEXT NOT NULL DEFAULT 'friends'"],
  ['allow_invites', 'ALTER TABLE users ADD COLUMN allow_invites INTEGER NOT NULL DEFAULT 1'],
  ['skill_rating', 'ALTER TABLE users ADD COLUMN skill_rating INTEGER NOT NULL DEFAULT 1000'],
  ['branch_id', "ALTER TABLE users ADD COLUMN branch_id TEXT NOT NULL DEFAULT 'nepexo'"],
  ['origin_platform', "ALTER TABLE users ADD COLUMN origin_platform TEXT NOT NULL DEFAULT 'nexus-arcade'"],
  ['nepexo_first_login_claimed', 'ALTER TABLE users ADD COLUMN nepexo_first_login_claimed INTEGER NOT NULL DEFAULT 0'],
  ['recovery_code_hash', 'ALTER TABLE users ADD COLUMN recovery_code_hash TEXT'],
];
for (const [col, sql] of userMigrations) {
  if (!userColSet.has(col)) {
    try {
      db.exec(sql);
    } catch {
      // ignore
    }
  }
}

const extPlatformCols = db.prepare('PRAGMA table_info(external_platforms)').all() as Array<{ name: string }>;
const extPlatformColSet = new Set(extPlatformCols.map((c) => c.name));
if (extPlatformCols.length > 0 && !extPlatformColSet.has('user_id')) {
  const legacyPlatforms = db
    .prepare('SELECT * FROM external_platforms')
    .all() as Array<Record<string, unknown>>;
  db.exec(`
    PRAGMA foreign_keys = OFF;
    DROP TABLE IF EXISTS external_platforms;
    CREATE TABLE external_platforms (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'nepexo',
      platform_name TEXT NOT NULL,
      platform_slug TEXT NOT NULL,
      platform_type TEXT NOT NULL DEFAULT 'web',
      allowed_origin TEXT NOT NULL DEFAULT '*',
      firebase_project_id TEXT,
      api_key_hash TEXT NOT NULL,
      api_key_prefix TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      total_transferred_nx INTEGER NOT NULL DEFAULT 0,
      last_synced_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    PRAGMA foreign_keys = ON;
  `);
  const insertMigrated = db.prepare(
    `INSERT OR IGNORE INTO external_platforms (
       id, user_id, branch_id, platform_name, platform_slug, platform_type,
       allowed_origin, api_key_hash, api_key_prefix, status, total_transferred_nx,
       created_at, updated_at
     ) VALUES (?, ?, 'nepexo', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const row of legacyPlatforms) {
    const nameStr = String(row.name || 'Partner App');
    const slugStr = nameStr.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || String(row.id);
    const ts = String(row.created_at || new Date().toISOString());
    insertMigrated.run(
      String(row.id),
      String(row.owner_id),
      nameStr,
      slugStr,
      String(row.platform_type || 'web'),
      String(row.allowed_origin || '*'),
      String(row.api_key_hash || ''),
      String(row.api_key_prefix || ''),
      String(row.status || 'active'),
      Number(row.total_transferred || 0),
      ts,
      ts
    );
  }
}

try {
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid) WHERE firebase_uid IS NOT NULL');
  db.exec('CREATE INDEX IF NOT EXISTS idx_nepexo_claims_email ON nepexo_branch_claims(email)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_ext_platforms_key_hash ON external_platforms(api_key_hash)');
} catch {
  // ignore
}

const txCols = db.prepare('PRAGMA table_info(transactions)').all() as Array<{ name: string }>;
if (!txCols.some((c) => c.name === 'balance_after')) {
  try {
    db.exec('ALTER TABLE transactions ADD COLUMN balance_after INTEGER');
  } catch {
    // ignore
  }
}

// Migrate legacy Roblox-style games table to new Arcade games schema
const gameCols = db.prepare('PRAGMA table_info(games)').all() as Array<{ name: string }>;
const gameColSet = new Set(gameCols.map((c) => c.name));
if (gameCols.length > 0 && !gameColSet.has('blueprint_json')) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    DROP TABLE IF EXISTS world_memory;
    DROP TABLE IF EXISTS game_likes;
    DROP TABLE IF EXISTS game_progress;
    DROP TABLE IF EXISTS marketplace_items;
    DROP TABLE IF EXISTS inventory;
    DROP TABLE IF EXISTS recent_plays;
    DROP TABLE IF EXISTS games;
    PRAGMA foreign_keys = ON;
  `);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    creator_id TEXT NOT NULL,
    creator_name TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    instructions TEXT NOT NULL DEFAULT '',
    controls_hint TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    thumbnail_url TEXT NOT NULL,
    blueprint_json TEXT,
    is_official INTEGER NOT NULL DEFAULT 0,
    is_featured INTEGER NOT NULL DEFAULT 0,
    featured_rank INTEGER NOT NULL DEFAULT 50,
    is_published INTEGER NOT NULL DEFAULT 0,
    plays_count INTEGER NOT NULL DEFAULT 0,
    likes_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS recent_plays (
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    last_played_at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS game_favorites (
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS game_scores (
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    best_time_ms INTEGER,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS publish_idempotency (
    idempotency_key TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    credits_after INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS friend_requests (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(sender_id, receiver_id),
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

const friendshipCols = db.prepare('PRAGMA table_info(friendships)').all() as Array<{ name: string }>;
if (friendshipCols.length > 0 && !friendshipCols.some((c) => c.name === 'user_a')) {
  const legacyAccepted = db
    .prepare("SELECT requester_id, addressee_id, created_at FROM friendships WHERE status = 'accepted'")
    .all() as Array<{ requester_id: string; addressee_id: string; created_at: string }>;
  db.exec('DROP TABLE IF EXISTS friendships;');
  db.exec(`
    CREATE TABLE friendships (
      user_a TEXT NOT NULL,
      user_b TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_a, user_b),
      FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  const ins = db.prepare('INSERT OR IGNORE INTO friendships (user_a, user_b, created_at) VALUES (?, ?, ?)');
  for (const row of legacyAccepted) {
    if (row.requester_id && row.addressee_id && row.requester_id !== row.addressee_id) {
      const [a, b] =
        row.requester_id < row.addressee_id
          ? [row.requester_id, row.addressee_id]
          : [row.addressee_id, row.requester_id];
      ins.run(a, b, row.created_at || new Date().toISOString());
    }
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS friendships (
    user_a TEXT NOT NULL,
    user_b TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_a, user_b),
    FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS blocked_users (
    blocker_id TEXT NOT NULL,
    blocked_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id),
    FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS recent_opponents (
    user_id TEXT NOT NULL,
    opponent_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    game_title TEXT NOT NULL,
    result TEXT NOT NULL DEFAULT 'played',
    last_played_at TEXT NOT NULL,
    PRIMARY KEY (user_id, opponent_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (opponent_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS player_skills (
    user_id TEXT NOT NULL,
    game_slug TEXT NOT NULL,
    rating INTEGER NOT NULL DEFAULT 1000,
    matches_played INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_slug),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS achievements (
    user_id TEXT NOT NULL,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    unlocked_at TEXT NOT NULL,
    PRIMARY KEY (user_id, code),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_chess_preferences (
    user_id TEXT PRIMARY KEY,
    config_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chess_ratings (
    user_id TEXT PRIMARY KEY,
    bullet INTEGER NOT NULL DEFAULT 1200,
    blitz INTEGER NOT NULL DEFAULT 1200,
    rapid INTEGER NOT NULL DEFAULT 1200,
    classical INTEGER NOT NULL DEFAULT 1200,
    puzzle_rating INTEGER NOT NULL DEFAULT 1200,
    games_played INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    puzzle_streak INTEGER NOT NULL DEFAULT 0,
    best_puzzle_streak INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chess_games (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    time_control TEXT NOT NULL,
    rated INTEGER NOT NULL DEFAULT 0,
    white_user_id TEXT,
    white_name TEXT NOT NULL,
    white_rating INTEGER NOT NULL DEFAULT 1200,
    black_user_id TEXT,
    black_name TEXT NOT NULL,
    black_rating INTEGER NOT NULL DEFAULT 1200,
    bot_id TEXT,
    result TEXT NOT NULL,
    termination TEXT NOT NULL,
    winner_color TEXT,
    white_delta INTEGER NOT NULL DEFAULT 0,
    black_delta INTEGER NOT NULL DEFAULT 0,
    final_fen TEXT NOT NULL,
    moves_json TEXT NOT NULL,
    pgn TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chess_rating_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    category TEXT NOT NULL,
    rating INTEGER NOT NULL,
    delta INTEGER NOT NULL,
    game_id TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chess_puzzle_progress (
    user_id TEXT NOT NULL,
    puzzle_id TEXT NOT NULL,
    solved INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 1,
    solved_at TEXT NOT NULL,
    PRIMARY KEY (user_id, puzzle_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS custom_positions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    fen TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'standard',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chess_bot_records (
    user_id TEXT NOT NULL,
    bot_id TEXT NOT NULL,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    fastest_win_moves INTEGER,
    best_time_ms INTEGER,
    first_beaten_at TEXT,
    last_played_at TEXT NOT NULL,
    PRIMARY KEY (user_id, bot_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

const chessGameCols = db.prepare('PRAGMA table_info(chess_games)').all() as Array<{ name: string }>;
const chessGameColSet = new Set(chessGameCols.map((c) => c.name));
if (!chessGameColSet.has('initial_fen')) {
  try {
    db.exec('ALTER TABLE chess_games ADD COLUMN initial_fen TEXT');
  } catch {
    // ignore
  }
}
if (!chessGameColSet.has('is_saved')) {
  try {
    db.exec('ALTER TABLE chess_games ADD COLUMN is_saved INTEGER NOT NULL DEFAULT 0');
  } catch {
    // ignore
  }
}

try {
  db.exec('CREATE INDEX IF NOT EXISTS idx_chess_games_white ON chess_games(white_user_id, created_at DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_chess_games_black ON chess_games(black_user_id, created_at DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_chess_rating_history_user ON chess_rating_history(user_id, created_at ASC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_custom_positions_user ON custom_positions(user_id, updated_at DESC)');
} catch {
  // ignore
}

try {
  db.prepare(
    `DELETE FROM trusted_firebase_projects WHERE owner_id = 'system' AND project_id != 'nepexox'`
  ).run();
  db.prepare(
    `INSERT OR IGNORE INTO trusted_firebase_projects (id, owner_id, project_id, auth_domain, label, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?)`
  ).run(
    'fbp_nepexox',
    'system',
    'nepexox',
    'nepexox.firebaseapp.com',
    'Nepexox Firebase Auth',
    new Date().toISOString()
  );
} catch {
  // ignore
}
