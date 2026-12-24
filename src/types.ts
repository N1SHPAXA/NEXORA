export type GameCategory =
  | 'Arcade'
  | 'Puzzle'
  | 'Racing & Driving'
  | 'Sports'
  | 'Action'
  | 'Strategy';

export type CustomGameTemplate =
  | 'dodge_arena'
  | 'brick_breaker'
  | 'sky_runner'
  | 'space_wave';

export type BlueprintBgStyle = 'midnight' | 'slate' | 'forest' | 'sunset' | 'ocean';
export type BlueprintSpecialRule = 'standard' | 'turbo' | 'shield_start' | 'double_points';

export interface BlueprintObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CustomGameBlueprint {
  template: CustomGameTemplate;
  themeColor: string;
  accentColor: string;
  bgStyle: BlueprintBgStyle;
  playerSpeed: number;
  difficulty: 'easy' | 'medium' | 'hard';
  enemyCount: number;
  enemySpeed: number;
  targetScore: number;
  lives: number;
  obstacles: BlueprintObstacle[];
  specialRule: BlueprintSpecialRule;
}

export type ActivityVisibility = 'everyone' | 'friends' | 'nobody';

export interface UserProfile {
  id: string;
  username: string;
  email?: string;
  bio: string;
  credits: number;
  creator_earnings: number;
  skill_rating?: number;
  activity_visibility?: ActivityVisibility;
  allow_invites?: boolean;
  firebase_uid?: string | null;
  branch_id?: string;
  origin_platform?: string;
  nepexo_first_login_claimed?: boolean;
  created_at: string;
}

export interface NepexoPlatformRecord {
  id: string;
  branch_id: string;
  platform_name: string;
  platform_slug: string;
  platform_type: 'web' | 'game_engine' | 'mobile' | 'bot';
  allowed_origin: string;
  firebase_project_id: string | null;
  api_key_prefix: string;
  status: 'active' | 'revoked';
  total_transferred_nx: number;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface NepexoBridgeVoucher {
  id: string;
  branch_id: string;
  voucher_code: string;
  amount_nx: number;
  source_platform: string;
  target_platform: string;
  status: 'active' | 'redeemed' | 'cancelled';
  redeemed_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface NepexoOverviewResponse {
  branchId: string;
  platformSlug: string;
  tokenSymbol: 'NEX';
  firstLoginRewardAmount: number;
  firstLoginClaimed: boolean;
  claimInfo: {
    first_platform: string;
    reward_amount: number;
    claimed_at: string;
  } | null;
  platforms: NepexoPlatformRecord[];
  vouchers: NepexoBridgeVoucher[];
}

export interface GameRecord {
  id: string;
  slug: string;
  creator_id: string;
  creator_name: string;
  title: string;
  description: string;
  instructions: string;
  controls_hint: string;
  category: GameCategory;
  thumbnail_url: string;
  blueprint: CustomGameBlueprint | null;
  is_official: boolean;
  is_featured: boolean;
  featured_rank: number;
  is_published: boolean;
  plays_count: number;
  likes_count: number;
  favorited?: boolean;
  created_at: string;
  updated_at: string;
}

export interface TransactionRecord {
  id: string;
  user_id: string;
  amount: number;
  tx_type:
    | 'signup_bonus'
    | 'game_publish'
    | 'gameplay_reward'
    | 'daily_bonus'
    | 'purchase'
    | 'creator_payout'
    | 'pass_purchase'
    | 'bridge_mint'
    | 'bridge_redeem'
    | 'external_transfer';
  description: string;
  reference_id: string | null;
  balance_after: number | null;
  created_at: string;
}

export interface LeaderboardEntry {
  user_id: string;
  username: string;
  score: number;
  best_time_ms: number | null;
  updated_at: string;
}

export type RoomVisibility = 'private' | 'friends' | 'public';

export interface RoomPlayer {
  userId: string;
  username: string;
  slot: 1 | 2;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
  skillRating: number;
  score: number;
  finished: boolean;
}

export interface RoomStateSnapshot {
  code: string;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  visibility: RoomVisibility;
  timeControlId?: string;
  rated?: boolean;
  status: 'waiting' | 'countdown' | 'playing' | 'finished';
  countdown: number;
  matchSeed: number;
  hostUserId: string;
  locked: boolean;
  players: RoomPlayer[];
  winnerUserId: string | null;
  reconnectToken?: string;
  latestState?: unknown;
  rematchVotes?: string[];
}

export interface FriendUser {
  id: string;
  username: string;
  bio: string;
  skill_rating: number;
  online: boolean;
  current_game_id: string | null;
  current_game_title: string | null;
  room_code: string | null;
  allow_invites: boolean;
}

export interface FriendRequestItem {
  id: string;
  user_id: string;
  username: string;
  skill_rating: number;
  created_at: string;
}

export interface RecentOpponentItem {
  opponent_id: string;
  username: string;
  game_id: string;
  game_title: string;
  result: string;
  last_played_at: string;
  online: boolean;
  is_friend: boolean;
}

export interface GameInviteNotification {
  inviteId: string;
  roomCode: string;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  fromUserId: string;
  fromUsername: string;
  createdAt: string;
}

export interface AchievementItem {
  code: string;
  title: string;
  unlocked_at: string;
}

export type AppView =
  | 'home'
  | 'chess-home'
  | 'play'
  | 'bots'
  | 'custom-board'
  | 'chess-void'
  | 'puzzles'
  | 'openings'
  | 'analysis'
  | 'infinit-analysis'
  | 'engine-brawl'
  | 'history'
  | 'leaderboard'
  | 'customize'
  | 'friends'
  | 'wallet'
  | 'profile'
  | 'download'
  | 'brawl-boom';

