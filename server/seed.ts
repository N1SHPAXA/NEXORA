import { db } from './db.ts';
import { hashPassword } from './security.ts';

interface OfficialSeedGame {
  id: string;
  slug: string;
  title: string;
  description: string;
  instructions: string;
  controls_hint: string;
  category: 'Arcade' | 'Puzzle' | 'Racing & Driving' | 'Sports';
  thumbnail_url: string;
  is_featured: number;
  featured_rank: number;
}

export const OFFICIAL_GAMES: OfficialSeedGame[] = [
  {
    id: 'game_nexus_ping_pong',
    slug: 'nexus-ping-pong',
    title: 'NEXUS Ping Pong',
    description:
      'Fast-paced table tennis with responsive paddle spin physics, 3 AI skill tiers, and local 2-player or multiplayer-ready match sync.',
    instructions:
      'Deflect the ball past your opponent paddle. Slice across the ball on contact to add spin and accelerate rallies. First to 7 points wins the match.',
    controls_hint: 'Mouse / Touch drag or W / S & Arrow Up / Down',
    category: 'Arcade',
    thumbnail_url: 'svg:nexus-ping-pong',
    is_featured: 1,
    featured_rank: 2,
  },
  {
    id: 'game_nexus_chess',
    slug: 'nexus-chess',
    title: 'NEXUS Chess',
    description:
      'Full tournament chess featuring legal move validation, castling, en passant, promotion, timers, move history, and 3 tactical AI bots.',
    instructions:
      'Select a piece to view legal moves. Protect your King, control the center, and deliver checkmate before your match clock expires.',
    controls_hint: 'Click or tap piece, then click destination square',
    category: 'Puzzle',
    thumbnail_url: '/src/assets/images/thumb_nexus_chess_1796742905660.jpg',
    is_featured: 1,
    featured_rank: 1,
  },
  {
    id: 'game_truck_simulator',
    slug: 'truck-simulator',
    title: 'Truck Simulator',
    description:
      'Haul freight across city blocks and coastal highways with articulated trailer physics, active traffic, cargo missions, and rig upgrades.',
    instructions:
      'Pick up cargo contracts at the depot, follow the directional GPS beacon to the drop-off bay, avoid traffic collisions, and upgrade your rig.',
    controls_hint: 'WASD / Arrow Keys or on-screen pedals & steering',
    category: 'Racing & Driving',
    thumbnail_url: '/src/assets/images/thumb_truck_simulator_1796742906293.jpg',
    is_featured: 1,
    featured_rank: 3,
  },
  {
    id: 'game_car_racing',
    slug: 'car-racing',
    title: 'Car Racing',
    description:
      'High-speed circuit racing across multiple tracks with rival AI drivers, nitro boost zones, drift handling, and 3-lap championship heats.',
    instructions:
      'Complete 3 laps ahead of rival racers. Hit glowing nitro strips and press Space or Boost on straightaways to overtake.',
    controls_hint: 'WASD / Arrows to drive · Space for Nitro Boost',
    category: 'Racing & Driving',
    thumbnail_url: '/src/assets/images/thumb_car_racing_1796742906928.jpg',
    is_featured: 1,
    featured_rank: 4,
  },
  {
    id: 'game_stack_tower',
    slug: 'stack-tower',
    title: 'Stack Tower',
    description:
      'Drop sliding blocks with pinpoint timing to build an impossibly tall skyline tower. Misaligned edges slice cleanly away.',
    instructions:
      'Click, tap, or press Space when the moving slab aligns directly over the block below. Chain 5 perfect drops to expand your slab width.',
    controls_hint: 'Click / Tap anywhere or press Spacebar',
    category: 'Arcade',
    thumbnail_url: 'svg:stack-tower',
    is_featured: 0,
    featured_rank: 7,
  },
  {
    id: 'game_2048',
    slug: 'game-2048',
    title: '2048',
    description:
      'Classic number-merging strategy puzzle with crisp slide transitions, undo support, and endless high-score chasing beyond 2048.',
    instructions:
      'Slide all tiles in one direction. When two matching numbers collide, they merge into their sum. Reach 2048 and push for higher tiles.',
    controls_hint: 'Arrow Keys / WASD or Swipe on touchscreens',
    category: 'Puzzle',
    thumbnail_url: 'svg:game-2048',
    is_featured: 0,
    featured_rank: 8,
  },
  {
    id: 'game_snake_arena',
    slug: 'snake-arena',
    title: 'Snake Arena',
    description:
      'Modern arcade snake with escalating arena levels, stone barriers, timed golden multipliers, and rapid speed progression.',
    instructions:
      'Collect energy orbs to grow and raise your score multiplier while avoiding arena walls, obstacles, and your own tail.',
    controls_hint: 'Arrow Keys / WASD or Touch D-Pad / Swipe',
    category: 'Arcade',
    thumbnail_url: 'svg:snake-arena',
    is_featured: 0,
    featured_rank: 9,
  },
  {
    id: 'game_flappy_challenge',
    slug: 'flappy-challenge',
    title: 'Flappy Challenge',
    description:
      'Precision flight obstacle challenge with tightening aerial gates, moving barriers at higher levels, and star coin bonuses.',
    instructions:
      'Tap or press Space to pulse upward. Thread through moving sky gates and grab bonus stars to unlock Gold and Platinum medals.',
    controls_hint: 'Click / Tap or Space / Up Arrow to flap',
    category: 'Arcade',
    thumbnail_url: 'svg:flappy-challenge',
    is_featured: 0,
    featured_rank: 10,
  },
  {
    id: 'game_basketball_hoops',
    slug: 'basketball-hoops',
    title: 'Basketball Hoops',
    description:
      'Realistic arc-physics basketball shooting with backboard bank shots, swish fireball streaks, and moving hoop rounds.',
    instructions:
      'Drag back from the ball or along the court to aim your trajectory arc and release to shoot. Chain clean swishes for 2x Fireball bonus.',
    controls_hint: 'Mouse / Touch drag-and-release to aim & shoot',
    category: 'Sports',
    thumbnail_url: '/src/assets/images/thumb_basketball_hoops_1796742907312.jpg',
    is_featured: 1,
    featured_rank: 5,
  },
  {
    id: 'game_football_penalty',
    slug: 'football-penalty',
    title: 'Football Penalty',
    description:
      'Step up to the penalty spot against a diving goalkeeper AI with top-corner curl shots, power meters, and 3 match difficulties.',
    instructions:
      'Choose target placement inside the goal frame, time your power bar, and bend the strike past the diving keeper over 5 shootout rounds.',
    controls_hint: 'Click / Tap goal target or drag to curve shot',
    category: 'Sports',
    thumbnail_url: 'svg:football-penalty',
    is_featured: 0,
    featured_rank: 11,
  },
  {
    id: 'game_space_shooter',
    slug: 'space-shooter',
    title: 'Space Shooter',
    description:
      'Vertical starfighter arcade combat with wave formations, spread-shot & shield power-ups, and boss cruisers every 3 stages.',
    instructions:
      'Pilot your starfighter to dodge incoming enemy plasma, collect weapon upgrades, and defeat boss dreadnoughts to clear sectors.',
    controls_hint: 'Mouse / Touch drag or WASD / Arrows (Auto-fire or Space)',
    category: 'Arcade',
    thumbnail_url: '/src/assets/images/thumb_space_shooter_1796742905746.jpg',
    is_featured: 1,
    featured_rank: 6,
  },
  {
    id: 'game_maze_escape',
    slug: 'maze-escape',
    title: 'Maze Escape',
    description:
      'Procedurally generated labyrinths with expanding grid sizes, security keycards, optional torchlight fog, and speedrun star ratings.',
    instructions:
      'Collect the golden keycard to unlock the exit portal, then race out of the labyrinth in as few moves and seconds as possible.',
    controls_hint: 'Arrow Keys / WASD, Swipe, or click adjacent tile',
    category: 'Puzzle',
    thumbnail_url: 'svg:maze-escape',
    is_featured: 0,
    featured_rank: 12,
  },
  {
    id: 'game_car_parking_master',
    slug: 'car-parking-master',
    title: 'Car Parking Master',
    description:
      'Precision steering simulator through tight garages, parallel bays, and traffic-cone chicanes without scraping bumpers.',
    instructions:
      'Steer smoothly into the highlighted parking bay and bring the car to a full stop inside the alignment zone before taking 3 hits.',
    controls_hint: 'WASD / Arrows or on-screen steering wheel & pedals',
    category: 'Racing & Driving',
    thumbnail_url: 'svg:car-parking-master',
    is_featured: 0,
    featured_rank: 13,
  },
  {
    id: 'game_memory_match',
    slug: 'memory-match',
    title: 'Memory Match',
    description:
      'Crisp card-flipping concentration challenge across 4 board sizes from Easy 4x3 up to Expert 6x5 with streak multipliers.',
    instructions:
      'Flip two cards per turn to uncover matching symbol pairs. Consecutive matches build your combo multiplier for top scores.',
    controls_hint: 'Click or tap cards to flip',
    category: 'Puzzle',
    thumbnail_url: 'svg:memory-match',
    is_featured: 0,
    featured_rank: 14,
  },
  {
    id: 'game_bubble_shooter',
    slug: 'bubble-shooter',
    title: 'Bubble Shooter',
    description:
      'Color-matching arcade cannon with wall-ricochet laser aim, floating cluster cascades, Bomb & Rainbow bubbles, and multi-stage boards.',
    instructions:
      'Bank shots off side walls to connect 3 or more matching bubbles. Drop unsupported clusters for massive cascade points.',
    controls_hint: 'Move mouse / touch to aim · Click / Tap to launch',
    category: 'Arcade',
    thumbnail_url: 'svg:bubble-shooter',
    is_featured: 0,
    featured_rank: 15,
  },
];

export function seedDatabase() {
  const now = new Date().toISOString();

  const existingDev = db
    .prepare('SELECT id FROM users WHERE id = ?')
    .get('usr_nexus_dev');

  if (!existingDev) {
    const devPass = hashPassword(`NexusDev_${Date.now()}_${Math.random()}`);
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, bio, credits, creator_earnings, avatar_config, privacy_level, chat_filter, age_mode, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '{}', 'public', 'strict', '13plus', ?)`
    ).run(
      'usr_nexus_dev',
      'NEXUS_Team',
      'team@nexus-arcade.internal',
      devPass,
      'Official NEXUS Development Team — creators of the 15 launch arcade, puzzle, racing, and sports titles.',
      10000,
      0,
      now
    );
  }

  // Upsert the 15 official developer games while preserving genuine plays_count and likes_count
  const findExisting = db.prepare('SELECT id, plays_count, likes_count FROM games WHERE slug = ?');
  const insertGame = db.prepare(
    `INSERT INTO games (
       id, slug, creator_id, creator_name, title, description, instructions, controls_hint,
       category, thumbnail_url, blueprint_json, is_official, is_featured, featured_rank,
       is_published, plays_count, likes_count, created_at, updated_at
     ) VALUES (?, ?, 'usr_nexus_dev', 'NEXUS Team', ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, 1, 0, 0, ?, ?)`
  );
  const updateOfficial = db.prepare(
    `UPDATE games SET
       title = ?, description = ?, instructions = ?, controls_hint = ?,
       category = ?, thumbnail_url = ?, is_official = 1, is_featured = ?,
       featured_rank = ?, is_published = 1
     WHERE id = ?`
  );

  for (const g of OFFICIAL_GAMES) {
    const existing = findExisting.get(g.slug) as { id: string } | undefined;
    if (!existing) {
      insertGame.run(
        g.id,
        g.slug,
        g.title,
        g.description,
        g.instructions,
        g.controls_hint,
        g.category,
        g.thumbnail_url,
        g.is_featured,
        g.featured_rank,
        now,
        now
      );
    } else {
      updateOfficial.run(
        g.title,
        g.description,
        g.instructions,
        g.controls_hint,
        g.category,
        g.thumbnail_url,
        g.is_featured,
        g.featured_rank,
        existing.id
      );
    }
  }
}
