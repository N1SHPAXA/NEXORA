export type GameCategory =
  | 'Open World'
  | 'Obby'
  | 'Racing'
  | 'Survival'
  | 'Simulator'
  | 'Battle Arena'
  | 'Roleplay'
  | 'Tycoon';

export type HairStyle = 'spiky' | 'bob' | 'mohawk' | 'visor' | 'ponytail' | 'crown';
export type AccessoryType = 'none' | 'jetpack' | 'cape' | 'wings' | 'halo' | 'backpack';
export type ShirtStyle = 'tactical' | 'hoodie' | 'racing' | 'explorer' | 'cyber' | 'executive';

export interface AvatarConfig {
  skinTone: string;
  hairStyle: HairStyle;
  hairColor: string;
  torsoColor: string;
  shirtStyle: ShirtStyle;
  legsColor: string;
  shoeColor: string;
  accessory: AccessoryType;
}

export type StudioObjectType =
  | 'platform'
  | 'ramp'
  | 'cube'
  | 'pillar'
  | 'tree'
  | 'crystal'
  | 'checkpoint'
  | 'goal'
  | 'hazard'
  | 'moving_platform'
  | 'lamp'
  | 'crate'
  | 'building';

export type StudioMaterialType = 'matte' | 'metallic' | 'neon' | 'glass';
export type StudioPhysicsType = 'solid' | 'passthrough' | 'hazard' | 'moving';

export interface StudioObject {
  id: string;
  type: StudioObjectType;
  name: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  material: StudioMaterialType;
  physics: StudioPhysicsType;
}

export interface WorldRules {
  maxPlayers: number;
  winCondition: 'explore' | 'reach_goal' | 'laps' | 'survive' | 'score' | 'combat';
  hazardDamage: number;
}

export interface WorldSceneConfig {
  mode: GameCategory;
  skyColor: string;
  fogColor: string;
  fogDensity: number;
  groundType: 'grass' | 'asphalt' | 'grid' | 'sand' | 'sky_void';
  gravity: number;
  moveSpeed: number;
  jumpForce: number;
  spawnPoint: [number, number, number];
  rules: WorldRules;
  objects: StudioObject[];
}

export interface UserProfile {
  id: string;
  username: string;
  email?: string;
  bio: string;
  credits: number;
  creator_earnings: number;
  avatar_config: AvatarConfig;
  privacy_level: 'public' | 'friends' | 'private';
  chat_filter: 'strict' | 'standard';
  age_mode: 'under13' | '13plus';
  firebase_uid?: string | null;
  created_at: string;
}

export interface GameRecord {
  id: string;
  creator_id: string;
  creator_name: string;
  title: string;
  description: string;
  category: GameCategory;
  thumbnail_url: string;
  scene_config: WorldSceneConfig;
  plays_count: number;
  likes_count: number;
  active_players: number;
  server_count: number;
  is_published: boolean;
  featured_rank: number;
  created_at: string;
  updated_at: string;
}

export interface ServerInstanceInfo {
  serverId: string;
  gameId: string;
  region: string;
  playerCount: number;
  maxPlayers: number;
  pingMs: number;
  players: { id: string; username: string }[];
}

export interface MarketplaceItem {
  id: string;
  creator_id: string;
  creator_name: string;
  title: string;
  description: string;
  item_type: 'hair' | 'outfit' | 'accessory' | 'game_pass';
  game_id: string | null;
  price: number;
  asset_key: string;
  color_hex: string;
  sales_count: number;
  owned?: boolean;
  created_at: string;
}

export interface TransactionRecord {
  id: string;
  user_id: string;
  amount: number;
  tx_type:
    | 'signup_bonus'
    | 'purchase'
    | 'creator_payout'
    | 'gameplay_reward'
    | 'pass_purchase'
    | 'bridge_mint'
    | 'bridge_redeem'
    | 'external_transfer';
  description: string;
  reference_id: string | null;
  created_at: string;
}

export interface ExternalPlatformRecord {
  id: string;
  owner_id: string;
  name: string;
  platform_type: 'web' | 'game_engine' | 'mobile' | 'bot';
  allowed_origin: string;
  webhook_url: string;
  api_key_prefix: string;
  status: 'active' | 'revoked';
  total_transferred: number;
  created_at: string;
}

export interface TokenVoucherRecord {
  id: string;
  code: string;
  creator_id: string;
  amount: number;
  target_platform: string;
  status: 'active' | 'redeemed' | 'cancelled';
  redeemed_platform?: string | null;
  created_at: string;
  redeemed_at?: string | null;
}

export interface TrustedFirebaseProjectRecord {
  id: string;
  owner_id: string;
  project_id: string;
  auth_domain: string;
  label: string;
  status: 'active' | 'revoked';
  created_at: string;
}

export interface FriendRelation {
  id: string;
  user_id: string;
  username: string;
  avatar_config: AvatarConfig;
  status: 'pending_incoming' | 'pending_outgoing' | 'friend' | 'following';
  online: boolean;
  current_game_id?: string | null;
  current_game_title?: string | null;
  current_server_id?: string | null;
}

export interface RemotePlayerState {
  id: string;
  username: string;
  avatar_config: AvatarConfig;
  position: [number, number, number];
  rotationY: number;
  animState: 'idle' | 'walk' | 'run' | 'jump' | 'wave';
  hp: number;
  score: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  text: string;
  timestamp: number;
  system?: boolean;
}

export interface LeaderboardEntry {
  user_id: string;
  username: string;
  score: number;
  best_time_ms: number | null;
}

export type CameraMode =
  | 'third_person'
  | 'over_shoulder'
  | 'first_person'
  | 'cinematic'
  | 'high_angle';

export interface WorldEventNode {
  id: string;
  pos: [number, number, number];
  claimedBy?: string | null;
  claimedByName?: string | null;
}

export interface WorldEventState {
  id: string;
  type: 'meteor_shower' | 'aether_surge' | 'storm_beacons';
  title: string;
  description: string;
  rewardCredits: number;
  nodes: WorldEventNode[];
  startedAt: number;
  expiresAt: number;
}

export interface WorldMemoryData {
  discoveredIds: string[];
  interactStates: Record<string, boolean>;
  eventsCompleted: number;
  cameraMode?: CameraMode;
  fov?: number;
  quality?: 'auto' | 'high' | 'performance';
  preferredWeather?: string;
}

export interface DirectMessageRecord {
  id: string;
  sender_id: string;
  sender_name: string;
  recipient_id: string;
  recipient_name: string;
  body: string;
  read_at: string | null;
  created_at: string;
}


