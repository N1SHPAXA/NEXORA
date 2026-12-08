import { db, DEFAULT_AVATAR_CONFIG } from './db.ts';
import { hashPassword } from './security.ts';
import type { WorldSceneConfig } from '../src/types.ts';

export function seedDatabase() {
  const existingUser = db
    .prepare('SELECT id FROM users WHERE id = ?')
    .get('usr_nexus_studio');

  if (!existingUser) {
    const now = new Date().toISOString();
    const demoPass = hashPassword('NexusCreator#2026!');
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, bio, credits, creator_earnings, avatar_config, privacy_level, chat_filter, age_mode, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'usr_nexus_studio',
      'NexusArchitect',
      'architect@nexus-worlds.internal',
      demoPass,
      'Lead world architect building flagship 3D experiences across Aether Isles, Skyline Obby, and Horizon Circuit.',
      5000,
      12400,
      JSON.stringify({
        ...DEFAULT_AVATAR_CONFIG,
        hairStyle: 'visor',
        hairColor: '#0EA5E9',
        torsoColor: '#1E293B',
        shirtStyle: 'cyber',
        accessory: 'jetpack',
      }),
      'public',
      'strict',
      '13plus',
      now
    );

    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, bio, credits, creator_earnings, avatar_config, privacy_level, chat_filter, age_mode, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'usr_sky_builder',
      'KaelenVFX',
      'kaelen@nexus-worlds.internal',
      demoPass,
      'Track designer and arena combat scripter.',
      1800,
      4300,
      JSON.stringify({
        ...DEFAULT_AVATAR_CONFIG,
        skinTone: '#C68642',
        hairStyle: 'mohawk',
        hairColor: '#F59E0B',
        torsoColor: '#DC2626',
        shirtStyle: 'racing',
        accessory: 'cape',
      }),
      'public',
      'strict',
      '13plus',
      now
    );
  }

  const gameCount = db.prepare('SELECT COUNT(*) as cnt FROM games').get() as { cnt: number };
  if (gameCount.cnt === 0) {
    const now = new Date().toISOString();

    const worlds: Array<{
      id: string;
      creator_id: string;
      creator_name: string;
      title: string;
      description: string;
      category: string;
      thumbnail_url: string;
      plays_count: number;
      likes_count: number;
      featured_rank: number;
      scene_config: WorldSceneConfig;
    }> = [
      {
        id: 'game_aether_isles',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Aether Isles',
        description:
          'Soar across suspended sky-citadel islands, cross architectural viaduct bridges, and collect resonant Aether Shards with friends in real-time exploration.',
        category: 'Open World',
        thumbnail_url: '/src/assets/images/hero_nexus_universe_1796698582489.jpg',
        plays_count: 14820,
        likes_count: 3420,
        featured_rank: 1,
        scene_config: {
          mode: 'Open World',
          skyColor: '#1E3A5F',
          fogColor: '#1E3A5F',
          fogDensity: 0.008,
          groundType: 'grass',
          gravity: 24,
          moveSpeed: 9,
          jumpForce: 11.5,
          spawnPoint: [0, 1.5, 0],
          rules: { maxPlayers: 24, winCondition: 'explore', hazardDamage: 0 },
          objects: [
            { id: 'obj_1', type: 'platform', name: 'Central Citadel Deck', position: [0, -0.5, 0], rotation: [0, 0, 0], scale: [18, 1, 18], color: '#334155', material: 'metallic', physics: 'solid' },
            { id: 'obj_2', type: 'pillar', name: 'Citadel Spire North', position: [0, 6, -14], rotation: [0, 0, 0], scale: [3, 12, 3], color: '#1E293B', material: 'metallic', physics: 'solid' },
            { id: 'obj_3', type: 'platform', name: 'Sky Bridge East', position: [15, 1.5, 0], rotation: [0, 0, 0], scale: [12, 0.8, 4], color: '#475569', material: 'metallic', physics: 'solid' },
            { id: 'obj_4', type: 'platform', name: 'Floating Sanctuary', position: [28, 3.5, 0], rotation: [0, 0, 0], scale: [14, 1.5, 14], color: '#15803D', material: 'matte', physics: 'solid' },
            { id: 'obj_5', type: 'tree', name: 'Sanctuary Pine 1', position: [25, 4.25, -3], rotation: [0, 0.4, 0], scale: [1.2, 1.2, 1.2], color: '#166534', material: 'matte', physics: 'solid' },
            { id: 'obj_6', type: 'tree', name: 'Sanctuary Pine 2', position: [31, 4.25, 4], rotation: [0, 1.2, 0], scale: [1.4, 1.4, 1.4], color: '#166534', material: 'matte', physics: 'solid' },
            { id: 'obj_7', type: 'crystal', name: 'Aether Shard Alpha', position: [28, 5.2, 0], rotation: [0, 0, 0], scale: [1.2, 1.8, 1.2], color: '#06B6D4', material: 'neon', physics: 'passthrough' },
            { id: 'obj_8', type: 'ramp', name: 'West Ascent Ramp', position: [-11, 1.2, 0], rotation: [0, Math.PI / 2, 0], scale: [4, 2.5, 8], color: '#64748B', material: 'metallic', physics: 'solid' },
            { id: 'obj_9', type: 'platform', name: 'Observatory Island', position: [-22, 2.5, 0], rotation: [0, 0, 0], scale: [12, 1, 12], color: '#334155', material: 'metallic', physics: 'solid' },
            { id: 'obj_10', type: 'crystal', name: 'Aether Shard Beta', position: [-22, 4, 0], rotation: [0, 0.5, 0], scale: [1.2, 1.8, 1.2], color: '#F59E0B', material: 'neon', physics: 'passthrough' },
          ],
        },
      },
      {
        id: 'game_skyline_obby',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Skyline Spire Obby',
        description:
          'Master precision jumps across suspended monoliths, moving aerial bridges, and rotating laser hazards to reach the sky summit portal.',
        category: 'Obby',
        thumbnail_url: '/src/assets/images/thumb_obby_skyline_1796698584551.jpg',
        plays_count: 23490,
        likes_count: 5110,
        featured_rank: 2,
        scene_config: {
          mode: 'Obby',
          skyColor: '#0F172A',
          fogColor: '#0F172A',
          fogDensity: 0.012,
          groundType: 'sky_void',
          gravity: 28,
          moveSpeed: 9.5,
          jumpForce: 12.2,
          spawnPoint: [0, 2, 0],
          rules: { maxPlayers: 20, winCondition: 'reach_goal', hazardDamage: 100 },
          objects: [
            { id: 'ob_start', type: 'platform', name: 'Launch Pad', position: [0, 0, 0], rotation: [0, 0, 0], scale: [8, 1, 8], color: '#1E293B', material: 'metallic', physics: 'solid' },
            { id: 'ob_1', type: 'platform', name: 'Step 01', position: [0, 0.8, -7], rotation: [0, 0, 0], scale: [3.5, 0.8, 3.5], color: '#0EA5E9', material: 'matte', physics: 'solid' },
            { id: 'ob_2', type: 'platform', name: 'Step 02', position: [3, 1.6, -12], rotation: [0, 0, 0], scale: [3.2, 0.8, 3.2], color: '#0EA5E9', material: 'matte', physics: 'solid' },
            { id: 'ob_3', type: 'moving_platform', name: 'Sky Ferry A', position: [0, 2.2, -18], rotation: [0, 0, 0], scale: [4, 0.7, 3.5], color: '#F59E0B', material: 'metallic', physics: 'moving' },
            { id: 'ob_cp1', type: 'checkpoint', name: 'Checkpoint 1', position: [0, 2.8, -25], rotation: [0, 0, 0], scale: [5, 0.6, 5], color: '#10B981', material: 'neon', physics: 'solid' },
            { id: 'ob_4', type: 'platform', name: 'Beam Bridge', position: [0, 2.8, -33], rotation: [0, 0, 0], scale: [2.4, 0.7, 9], color: '#334155', material: 'metallic', physics: 'solid' },
            { id: 'ob_haz1', type: 'hazard', name: 'Laser Sweeper', position: [0, 3.7, -33], rotation: [0, 0, 0], scale: [4.5, 0.4, 0.4], color: '#EF4444', material: 'neon', physics: 'hazard' },
            { id: 'ob_5', type: 'platform', name: 'Hex Pad 1', position: [-3.5, 4.0, -41], rotation: [0, 0, 0], scale: [3.2, 0.8, 3.2], color: '#06B6D4', material: 'matte', physics: 'solid' },
            { id: 'ob_6', type: 'platform', name: 'Hex Pad 2', position: [2.5, 5.2, -46], rotation: [0, 0, 0], scale: [3.2, 0.8, 3.2], color: '#06B6D4', material: 'matte', physics: 'solid' },
            { id: 'ob_moving2', type: 'moving_platform', name: 'Sky Ferry B', position: [0, 6.2, -52], rotation: [0, 0, 0], scale: [4, 0.7, 3.5], color: '#F59E0B', material: 'metallic', physics: 'moving' },
            { id: 'ob_goal', type: 'goal', name: 'Summit Victory Portal', position: [0, 7.0, -60], rotation: [0, 0, 0], scale: [7, 1, 7], color: '#F59E0B', material: 'neon', physics: 'solid' },
          ],
        },
      },
      {
        id: 'game_horizon_circuit',
        creator_id: 'usr_sky_builder',
        creator_name: 'KaelenVFX',
        title: 'Horizon Circuit',
        description:
          'Pilot custom high-speed track machines around an elevated coastal asphalt circuit with turbo boost pads, tight chicanes, and live lap leaderboards.',
        category: 'Racing',
        thumbnail_url: '/src/assets/images/thumb_apex_racing_1796698583695.jpg',
        plays_count: 19240,
        likes_count: 4290,
        featured_rank: 3,
        scene_config: {
          mode: 'Racing',
          skyColor: '#1E1B2E',
          fogColor: '#2D243B',
          fogDensity: 0.006,
          groundType: 'asphalt',
          gravity: 26,
          moveSpeed: 28,
          jumpForce: 8,
          spawnPoint: [0, 1.2, 34],
          rules: { maxPlayers: 12, winCondition: 'laps', hazardDamage: 0 },
          objects: [
            { id: 'rc_gate', type: 'goal', name: 'Start / Finish Gantry', position: [0, 3, 34], rotation: [0, 0, 0], scale: [10, 6, 1.5], color: '#06B6D4', material: 'neon', physics: 'passthrough' },
            { id: 'rc_b1', type: 'pillar', name: 'Apex Pylon North', position: [0, 3, -38], rotation: [0, 0, 0], scale: [4, 6, 4], color: '#F59E0B', material: 'metallic', physics: 'solid' },
            { id: 'rc_b2', type: 'building', name: 'Grandstand Alpha', position: [14, 3, 20], rotation: [0, 0, 0], scale: [6, 6, 22], color: '#1E293B', material: 'metallic', physics: 'solid' },
          ],
        },
      },
      {
        id: 'game_timberfall_survival',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Timberfall Valley',
        description:
          'Gather glowing mineral crystals and pine timber across a twilight wilderness valley, tend the central campfire, and upgrade your outpost before dusk storms hit.',
        category: 'Survival',
        thumbnail_url: '/src/assets/images/thumb_survival_island_1796698583042.jpg',
        plays_count: 11650,
        likes_count: 2740,
        featured_rank: 4,
        scene_config: {
          mode: 'Survival',
          skyColor: '#0C1421',
          fogColor: '#0C1421',
          fogDensity: 0.015,
          groundType: 'grass',
          gravity: 24,
          moveSpeed: 8.5,
          jumpForce: 10.5,
          spawnPoint: [0, 1.5, 4],
          rules: { maxPlayers: 16, winCondition: 'survive', hazardDamage: 15 },
          objects: [
            { id: 'sv_tower', type: 'building', name: 'Watchtower Outpost', position: [-8, 3, -8], rotation: [0, 0.4, 0], scale: [5, 6, 5], color: '#78350F', material: 'matte', physics: 'solid' },
            { id: 'sv_tree1', type: 'tree', name: 'Pine Alpha', position: [10, 0, -6], rotation: [0, 0, 0], scale: [1.5, 1.5, 1.5], color: '#14532D', material: 'matte', physics: 'solid' },
            { id: 'sv_tree2', type: 'tree', name: 'Pine Beta', position: [-14, 0, 8], rotation: [0, 1, 0], scale: [1.7, 1.7, 1.7], color: '#14532D', material: 'matte', physics: 'solid' },
            { id: 'sv_crys1', type: 'crystal', name: 'Azure Vein', position: [14, 1, 10], rotation: [0, 0, 0], scale: [1.4, 2.2, 1.4], color: '#38BDF8', material: 'neon', physics: 'passthrough' },
            { id: 'sv_crys2', type: 'crystal', name: 'Amber Vein', position: [-16, 1, -14], rotation: [0, 0.6, 0], scale: [1.4, 2.2, 1.4], color: '#F59E0B', material: 'neon', physics: 'passthrough' },
          ],
        },
      },
      {
        id: 'game_vanguard_arena',
        creator_id: 'usr_sky_builder',
        creator_name: 'KaelenVFX',
        title: 'Vanguard Courtyard',
        description:
          'Fast-paced multiplayer tactical arena with elevated steel catwalks, cover monoliths, and server-validated plasma blasters. Outmaneuver rivals and top the match board.',
        category: 'Battle Arena',
        thumbnail_url: '/src/assets/images/thumb_arena_combat_1796698584556.jpg',
        plays_count: 17810,
        likes_count: 3980,
        featured_rank: 5,
        scene_config: {
          mode: 'Battle Arena',
          skyColor: '#0F131D',
          fogColor: '#0F131D',
          fogDensity: 0.01,
          groundType: 'grid',
          gravity: 26,
          moveSpeed: 10.5,
          jumpForce: 11.5,
          spawnPoint: [0, 1.5, 18],
          rules: { maxPlayers: 16, winCondition: 'combat', hazardDamage: 25 },
          objects: [
            { id: 'ar_cov1', type: 'cube', name: 'Steel Monolith West', position: [-8, 2, 0], rotation: [0, 0, 0], scale: [3.5, 4, 3.5], color: '#475569', material: 'metallic', physics: 'solid' },
            { id: 'ar_cov2', type: 'cube', name: 'Steel Monolith East', position: [8, 2, 0], rotation: [0, 0, 0], scale: [3.5, 4, 3.5], color: '#475569', material: 'metallic', physics: 'solid' },
            { id: 'ar_catwalk', type: 'platform', name: 'Center Overpass', position: [0, 4.2, 0], rotation: [0, 0, 0], scale: [12, 0.6, 4], color: '#334155', material: 'metallic', physics: 'solid' },
            { id: 'ar_ramp_w', type: 'ramp', name: 'West Ramp', position: [-9, 2.1, -6], rotation: [0, 0, 0], scale: [3.5, 4.2, 7], color: '#64748B', material: 'metallic', physics: 'solid' },
            { id: 'ar_ramp_e', type: 'ramp', name: 'East Ramp', position: [9, 2.1, 6], rotation: [0, Math.PI, 0], scale: [3.5, 4.2, 7], color: '#64748B', material: 'metallic', physics: 'solid' },
          ],
        },
      },
      {
        id: 'game_fusion_tycoon',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Fusion Core Tycoon',
        description:
          'Step onto holographic build pads to unlock automated ore extractors, conveyor lines, solar arrays, and fusion reactors to build an energy empire.',
        category: 'Tycoon',
        thumbnail_url: '/src/assets/images/thumb_tycoon_factory_1796698583324.jpg',
        plays_count: 16400,
        likes_count: 3750,
        featured_rank: 6,
        scene_config: {
          mode: 'Tycoon',
          skyColor: '#13243A',
          fogColor: '#13243A',
          fogDensity: 0.008,
          groundType: 'grid',
          gravity: 24,
          moveSpeed: 9.5,
          jumpForce: 11,
          spawnPoint: [0, 1.5, 14],
          rules: { maxPlayers: 12, winCondition: 'score', hazardDamage: 0 },
          objects: [
            { id: 'ty_base', type: 'platform', name: 'Command Foundation', position: [0, 0.1, 0], rotation: [0, 0, 0], scale: [26, 0.3, 26], color: '#1E293B', material: 'metallic', physics: 'solid' },
            { id: 'ty_dome', type: 'building', name: 'Refinery Core', position: [0, 3, -10], rotation: [0, 0, 0], scale: [6, 6, 6], color: '#0284C7', material: 'metallic', physics: 'solid' },
          ],
        },
      },
      {
        id: 'game_quantum_miner',
        creator_id: 'usr_sky_builder',
        creator_name: 'KaelenVFX',
        title: 'Quantum Miner Simulator',
        description:
          'Crack radiant quantum crystals across crater sectors, fill your pack, upgrade laser drill tiers, and unlock rare Nexus Credit milestones.',
        category: 'Simulator',
        thumbnail_url: 'procedural:simulator',
        plays_count: 9840,
        likes_count: 2110,
        featured_rank: 7,
        scene_config: {
          mode: 'Simulator',
          skyColor: '#17152B',
          fogColor: '#17152B',
          fogDensity: 0.011,
          groundType: 'sand',
          gravity: 24,
          moveSpeed: 9.5,
          jumpForce: 11,
          spawnPoint: [0, 1.5, 10],
          rules: { maxPlayers: 18, winCondition: 'score', hazardDamage: 0 },
          objects: [
            { id: 'qm_hub', type: 'platform', name: 'Refinery Pad', position: [0, 0.2, 10], rotation: [0, 0, 0], scale: [8, 0.4, 8], color: '#0EA5E9', material: 'neon', physics: 'solid' },
            { id: 'qm_c1', type: 'crystal', name: 'Cobalt Cluster', position: [-8, 1.2, -4], rotation: [0, 0.4, 0], scale: [1.8, 2.6, 1.8], color: '#06B6D4', material: 'neon', physics: 'solid' },
            { id: 'qm_c2', type: 'crystal', name: 'Solar Cluster', position: [9, 1.4, -8], rotation: [0, 1.1, 0], scale: [2.0, 3.0, 2.0], color: '#F59E0B', material: 'neon', physics: 'solid' },
            { id: 'qm_c3', type: 'crystal', name: 'Emerald Cluster', position: [0, 1.6, -16], rotation: [0, 0.8, 0], scale: [2.2, 3.4, 2.2], color: '#10B981', material: 'neon', physics: 'solid' },
          ],
        },
      },
      {
        id: 'game_crescent_harbor',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Crescent Harbor Plaza',
        description:
          'Socialize at the coastal boardwalk plaza, explore cafes and studio lofts, express yourself with custom emotes, and invite friends to hang out.',
        category: 'Roleplay',
        thumbnail_url: 'procedural:roleplay',
        plays_count: 13210,
        likes_count: 3090,
        featured_rank: 8,
        scene_config: {
          mode: 'Roleplay',
          skyColor: '#1A365D',
          fogColor: '#1A365D',
          fogDensity: 0.007,
          groundType: 'grass',
          gravity: 24,
          moveSpeed: 8.5,
          jumpForce: 10.5,
          spawnPoint: [0, 1.5, 10],
          rules: { maxPlayers: 30, winCondition: 'explore', hazardDamage: 0 },
          objects: [
            { id: 'rp_plaza', type: 'platform', name: 'Harbor Boardwalk', position: [0, 0.1, 0], rotation: [0, 0, 0], scale: [24, 0.3, 24], color: '#94A3B8', material: 'matte', physics: 'solid' },
            { id: 'rp_cafe', type: 'building', name: 'Skyline Cafe', position: [-10, 3, -8], rotation: [0, 0, 0], scale: [7, 6, 7], color: '#F59E0B', material: 'matte', physics: 'solid' },
            { id: 'rp_studio', type: 'building', name: 'Creator Loft', position: [10, 3.5, -8], rotation: [0, 0, 0], scale: [7, 7, 7], color: '#0EA5E9', material: 'glass', physics: 'solid' },
            { id: 'rp_lamp1', type: 'lamp', name: 'Harbor Lamp 1', position: [-5, 2, 4], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#FDE68A', material: 'neon', physics: 'solid' },
            { id: 'rp_lamp2', type: 'lamp', name: 'Harbor Lamp 2', position: [5, 2, 4], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#FDE68A', material: 'neon', physics: 'solid' },
          ],
        },
      },
    ];

    const insertGame = db.prepare(
      `INSERT INTO games (id, creator_id, creator_name, title, description, category, thumbnail_url, scene_config, plays_count, likes_count, is_published, featured_rank, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    );

    for (const g of worlds) {
      insertGame.run(
        g.id,
        g.creator_id,
        g.creator_name,
        g.title,
        g.description,
        g.category,
        g.thumbnail_url,
        JSON.stringify(g.scene_config),
        g.plays_count,
        g.likes_count,
        g.featured_rank,
        now,
        now
      );
    }
  }

  const itemCount = db.prepare('SELECT COUNT(*) as cnt FROM marketplace_items').get() as { cnt: number };
  if (itemCount.cnt === 0) {
    const now = new Date().toISOString();
    const items = [
      {
        id: 'item_hair_visor',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Apex Cyber Visor',
        description: 'Sleek holographic tactical visor helm with cyan optical strip.',
        item_type: 'hair',
        game_id: null,
        price: 120,
        asset_key: 'visor',
        color_hex: '#06B6D4',
        sales_count: 420,
      },
      {
        id: 'item_hair_crown',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Solar Sovereign Crown',
        description: 'Brushed gold sovereign crown forged for champion builders.',
        item_type: 'hair',
        game_id: null,
        price: 250,
        asset_key: 'crown',
        color_hex: '#F59E0B',
        sales_count: 185,
      },
      {
        id: 'item_acc_jetpack',
        creator_id: 'usr_sky_builder',
        creator_name: 'KaelenVFX',
        title: 'Ion Thruster Jetpack',
        description: 'Twin-nozzle orbital thruster pack with glowing exhaust rings.',
        item_type: 'accessory',
        game_id: null,
        price: 180,
        asset_key: 'jetpack',
        color_hex: '#0EA5E9',
        sales_count: 312,
      },
      {
        id: 'item_acc_wings',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Aether Glider Wings',
        description: 'Articulated aero-foil wings built for high-altitude sky islands.',
        item_type: 'accessory',
        game_id: null,
        price: 220,
        asset_key: 'wings',
        color_hex: '#38BDF8',
        sales_count: 264,
      },
      {
        id: 'item_acc_cape',
        creator_id: 'usr_sky_builder',
        creator_name: 'KaelenVFX',
        title: 'Vanguard Mantle Cape',
        description: 'Flowing armored arena cape worn by Vanguard champions.',
        item_type: 'accessory',
        game_id: null,
        price: 140,
        asset_key: 'cape',
        color_hex: '#EF4444',
        sales_count: 290,
      },
      {
        id: 'item_outfit_cyber',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Quantum Exo-Suit',
        description: 'High-contrast armored chassis with luminous reactor chestplate.',
        item_type: 'outfit',
        game_id: null,
        price: 160,
        asset_key: 'cyber',
        color_hex: '#0F172A',
        sales_count: 340,
      },
      {
        id: 'item_pass_obby_vip',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Skyline Obby — Gravity Boost Pass',
        description: 'Unlocks +15% jump impulse and golden trail in Skyline Spire Obby.',
        item_type: 'game_pass',
        game_id: 'game_skyline_obby',
        price: 150,
        asset_key: 'pass_gravity',
        color_hex: '#F59E0B',
        sales_count: 510,
      },
      {
        id: 'item_pass_tycoon_2x',
        creator_id: 'usr_nexus_studio',
        creator_name: 'NexusArchitect',
        title: 'Fusion Core — 2x Ore Multiplier',
        description: 'Doubles fusion processor payout speed in Fusion Core Tycoon.',
        item_type: 'game_pass',
        game_id: 'game_fusion_tycoon',
        price: 200,
        asset_key: 'pass_2x_ore',
        color_hex: '#10B981',
        sales_count: 445,
      },
    ];

    const insertItem = db.prepare(
      `INSERT INTO marketplace_items (id, creator_id, creator_name, title, description, item_type, game_id, price, asset_key, color_hex, sales_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const it of items) {
      insertItem.run(
        it.id,
        it.creator_id,
        it.creator_name,
        it.title,
        it.description,
        it.item_type,
        it.game_id,
        it.price,
        it.asset_key,
        it.color_hex,
        it.sales_count,
        now
      );
    }
  }
}
