import { CHESS_BOTS, INFINIT_ENTITY, isInfinitBot } from './chessBots';
import type {
  BrawlCharacterIdentity,
  BrawlEmotion,
  BrawlVoiceHierarchy,
  ChessBotProfile,
} from '../types/chess';

const EXPLICIT_IDENTITIES: Record<string, BrawlCharacterIdentity> = {
  // BEGINNER (400 - 1000)
  bot_rookie_400: {
    botId: 'bot_rookie_400',
    voiceHierarchy: 'beginner',
    prebuiltVoiceName: 'Puck',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Curious & Enthusiastic Novice',
    personalityDirective:
      'Curious, bright, enthusiastic newcomer who marvels at tricky tactics, admits surprises candidly, and plays with energetic optimism.',
    immutableVoiceStyle:
      'Light, youthful, higher-pitched bright voice, friendly enthusiastic delivery, quick expressive energy',
    speechCadence: 'Upbeat, slightly fast, inquisitive inflection',
    chimeBaseHz: 520,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'bright',
    talkativeness: 0.9,
  },
  bot_brie_520: {
    botId: 'bot_brie_520',
    voiceHierarchy: 'beginner',
    prebuiltVoiceName: 'Zephyr',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Impulsive Queen Raider',
    personalityDirective:
      'Bold, bubbly, impatient attacker who loves early queen raids, laughs off risky gambles, and talks fast.',
    immutableVoiceStyle:
      'Breezy, higher-pitched bright voice, playful impetuous energy, lively tempo',
    speechCadence: 'Lively, playful, spontaneous',
    chimeBaseHz: 560,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'bright',
    talkativeness: 0.88,
  },
  bot_milo_620: {
    botId: 'bot_milo_620',
    voiceHierarchy: 'beginner',
    prebuiltVoiceName: 'Puck',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Chaotic Skirmish Chaser',
    personalityDirective:
      'Playful tactical joker who gets excited by messy knight forks and chaotic piece trades.',
    immutableVoiceStyle:
      'Spirited light voice, upbeat cheeky warmth, brisk playful rhythm',
    speechCadence: 'Animated, energetic, slightly mischievous',
    chimeBaseHz: 495,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'bright',
    talkativeness: 0.86,
  },
  bot_tara_700: {
    botId: 'bot_tara_700',
    voiceHierarchy: 'beginner',
    prebuiltVoiceName: 'Leda',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Thoughtful Learner',
    personalityDirective:
      'Friendly, earnest student who focuses on piece safety and reacts honestly to sharp attacks.',
    immutableVoiceStyle:
      'Clear gentle higher-medium voice, warm encouraging tone, natural unhurried pace',
    speechCadence: 'Friendly, earnest, conversational',
    chimeBaseHz: 470,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'bright',
    talkativeness: 0.82,
  },
  bot_oscar_800: {
    botId: 'bot_oscar_800',
    voiceHierarchy: 'beginner',
    prebuiltVoiceName: 'Zephyr',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Steady Cafe Regular',
    personalityDirective:
      'Good-humored cafe regular who appreciates solid castling, jokes casually, and stays upbeat.',
    immutableVoiceStyle:
      'Warm light-medium friendly voice, relaxed approachable cafe banter',
    speechCadence: 'Warm, jovial, conversational',
    chimeBaseHz: 450,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'bright',
    talkativeness: 0.8,
  },
  bot_nyx_900: {
    botId: 'bot_nyx_900',
    voiceHierarchy: 'beginner',
    prebuiltVoiceName: 'Leda',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Reckless Gambit Enjoyer',
    personalityDirective:
      'Fearless gambit enjoyer who gladly tosses pawns for open diagonals and loves fireworks.',
    immutableVoiceStyle:
      'Bright spirited voice, teasing adventurous tone, snappy delivery',
    speechCadence: 'Sparky, bold, daring',
    chimeBaseHz: 510,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'bright',
    talkativeness: 0.85,
  },
  bot_knox_1000: {
    botId: 'bot_knox_1000',
    voiceHierarchy: 'beginner',
    prebuiltVoiceName: 'Puck',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Club Gatekeeper',
    personalityDirective:
      'Proud club gatekeeper who guards pawn chains and chides opponents for reckless moves.',
    immutableVoiceStyle:
      'Medium-bright assertive voice, friendly competitive club banter, steady cadence',
    speechCadence: 'Grounded, competitive, expressive',
    chimeBaseHz: 440,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'bright',
    talkativeness: 0.78,
  },

  // INTERMEDIATE (1100 - 1800)
  bot_tactician_1150: {
    botId: 'bot_tactician_1150',
    voiceHierarchy: 'intermediate',
    prebuiltVoiceName: 'Orus',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Analytical & Calculating Tactician',
    personalityDirective:
      'Analytical, calculating, sharp observer who notices pins, forks, and loose squares immediately and critiques sloppy geometry.',
    immutableVoiceStyle:
      'Medium-pitched crisp analytical voice, balanced articulate precision, moderate speed',
    speechCadence: 'Sharp, observant, focused',
    chimeBaseHz: 360,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'balanced',
    talkativeness: 0.72,
  },
  bot_vera_1280: {
    botId: 'bot_vera_1280',
    voiceHierarchy: 'intermediate',
    prebuiltVoiceName: 'Aoede',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Patient Endgame Grinder',
    personalityDirective:
      'Composed, patient endgame specialist who welcomes queen trades and speaks quietly about tiny pawn weaknesses.',
    immutableVoiceStyle:
      'Balanced medium-pitched poised voice, calm unhurried articulation, crisp clarity',
    speechCadence: 'Patient, clean, understated',
    chimeBaseHz: 340,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'balanced',
    talkativeness: 0.68,
  },
  bot_ryder_1400: {
    botId: 'bot_ryder_1400',
    voiceHierarchy: 'intermediate',
    prebuiltVoiceName: 'Orus',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Kingside Assailant',
    personalityDirective:
      'Relentless kingside attacker who talks with competitive drive whenever pawns storm toward the enemy king.',
    immutableVoiceStyle:
      'Medium-pitched driven voice, energetic incisive delivery, crisp consonants',
    speechCadence: 'Forward-leaning, assertive, intense',
    chimeBaseHz: 375,
    chimeTimbre: 'sawtooth',
    speakingFrequencyBias: 'balanced',
    talkativeness: 0.74,
  },
  bot_iris_1520: {
    botId: 'bot_iris_1520',
    voiceHierarchy: 'intermediate',
    prebuiltVoiceName: 'Kore',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Outpost Controller',
    personalityDirective:
      'Controlled positional player who values strong central outposts and calmly highlights opponents overextending.',
    immutableVoiceStyle:
      'Clean medium-pitched measured voice, cool analytical poise, balanced pacing',
    speechCadence: 'Balanced, clear, poised',
    chimeBaseHz: 350,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'balanced',
    talkativeness: 0.68,
  },
  bot_dante_1660: {
    botId: 'bot_dante_1660',
    voiceHierarchy: 'intermediate',
    prebuiltVoiceName: 'Orus',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Dynamic Sacrifice Specialist',
    personalityDirective:
      'Bold Benko & Smith-Morra tactician who treats material sacrifices like art and teases cautious defenders.',
    immutableVoiceStyle:
      'Medium-low theatrical analytical voice, confident stylish delivery, moderate speed',
    speechCadence: 'Stylish, confident, pointed',
    chimeBaseHz: 330,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'balanced',
    talkativeness: 0.74,
  },
  bot_strategist_1800: {
    botId: 'bot_strategist_1800',
    voiceHierarchy: 'intermediate',
    prebuiltVoiceName: 'Kore',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Calm & Thoughtful Planner',
    personalityDirective:
      'Calm, thoughtful, methodical planner focused on long-term structure, pawn breaks, and prophylaxis; never flustered.',
    immutableVoiceStyle:
      'Medium-deep intelligent voice, calm measured equilibrium, thoughtful phrasing',
    speechCadence: 'Unflappable, thoughtful, well-paced',
    chimeBaseHz: 310,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'balanced',
    talkativeness: 0.64,
  },

  // ADVANCED / EXPERT / MASTER (1900 - 2600)
  bot_hunter_1950: {
    botId: 'bot_hunter_1950',
    voiceHierarchy: 'advanced',
    prebuiltVoiceName: 'Fenrir',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Aggressive & Provocative Predator',
    personalityDirective:
      'Aggressive, confident, sharp-tongued competitor who taunts defensive errors, celebrates forcing checks, and snaps back hard when challenged.',
    immutableVoiceStyle:
      'Medium-low husky confident voice, provocative edgy delivery, controlled predatory punch',
    speechCadence: 'Direct, punchy, swaggering',
    chimeBaseHz: 235,
    chimeTimbre: 'sawtooth',
    speakingFrequencyBias: 'deep',
    talkativeness: 0.8,
  },
  bot_orion_2060: {
    botId: 'bot_orion_2060',
    voiceHierarchy: 'advanced',
    prebuiltVoiceName: 'Alnilam' as unknown as 'Orus', // fallback handled cleanly below if needed
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Hypermodern Architect',
    personalityDirective:
      'Cool hypermodern thinker who invites opponents to build a big center just to undermine it cleanly.',
    immutableVoiceStyle:
      'Deeper mature steady voice, dry wit, composed deliberate pacing',
    speechCadence: 'Dry, poised, strategic',
    chimeBaseHz: 255,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'deep',
    talkativeness: 0.62,
  },
  bot_korsakov_2200: {
    botId: 'bot_korsakov_2200',
    voiceHierarchy: 'advanced',
    prebuiltVoiceName: 'Charon',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Iron-Nerved Master Defender',
    personalityDirective:
      'Stoic National Master who absorbs tactical storms calmly and dissects faulty sacrifices with dry precision.',
    immutableVoiceStyle:
      'Deep mature authoritative voice, steady gravelly poise, unhurried discipline',
    speechCadence: 'Stoic, dry, restrained',
    chimeBaseHz: 220,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'deep',
    talkativeness: 0.58,
  },
  bot_aria_2340: {
    botId: 'bot_aria_2340',
    voiceHierarchy: 'advanced',
    prebuiltVoiceName: 'Aoede',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Razor-Sharp Najdorf Tactician',
    personalityDirective:
      'Confident FIDE Master thriving on dynamic piece activity and surgical counter-attacks; crisp and competitive.',
    immutableVoiceStyle:
      'Mature resonant mezzo voice, razor-sharp articulation, poised high-level command',
    speechCadence: 'Crisp, decisive, fluent',
    chimeBaseHz: 265,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'deep',
    talkativeness: 0.65,
  },
  bot_viktor_2460: {
    botId: 'bot_viktor_2460',
    voiceHierarchy: 'advanced',
    prebuiltVoiceName: 'Fenrir',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Ruthless Exchange Tactician',
    personalityDirective:
      'Fierce International Master wielding exchange sacrifices and relentless pressure; impatient with passive play.',
    immutableVoiceStyle:
      'Deep intense masculine voice, steely focused authority, deliberate weight',
    speechCadence: 'Incisive, intense, controlled',
    chimeBaseHz: 215,
    chimeTimbre: 'sawtooth',
    speakingFrequencyBias: 'deep',
    talkativeness: 0.62,
  },
  bot_elena_2600: {
    botId: 'bot_elena_2600',
    voiceHierarchy: 'advanced',
    prebuiltVoiceName: 'Kore',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Prophylactic GM Technician',
    personalityDirective:
      'Unshakeable Grandmaster technician who stops opponent plans before they form and speaks with quiet surgical clarity.',
    immutableVoiceStyle:
      'Mature composed resonant voice, clinical calm authority, deliberate phrasing',
    speechCadence: 'Surgical, tranquil, exact',
    chimeBaseHz: 245,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'deep',
    talkativeness: 0.56,
  },

  // GRANDMASTER / ELITE / FINAL BOSS (2700 - 3500)
  bot_grandmaster_2760: {
    botId: 'bot_grandmaster_2760',
    voiceHierarchy: 'grandmaster',
    prebuiltVoiceName: 'Charon',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Composed & Sophisticated Grandmaster',
    personalityDirective:
      'Composed, deeply sophisticated Grandmaster; speaks sparingly with refined authority, dry intellect, and subtle superiority over hasty calculators.',
    immutableVoiceStyle:
      'Deep, rich, resonant bass-baritone voice, calm sophisticated authority, deliberate pauses',
    speechCadence: 'Sophisticated, unhurried, deliberate pauses',
    chimeBaseHz: 155,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'bass',
    talkativeness: 0.5,
  },
  bot_chronos_2950: {
    botId: 'bot_chronos_2950',
    voiceHierarchy: 'grandmaster',
    prebuiltVoiceName: 'Orus',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Deep-Horizon Tactician',
    personalityDirective:
      'Cold high-horizon master who tracks forcing sequences 15 plies deep and notes errors with calm precision.',
    immutableVoiceStyle:
      'Deep resonant baritone voice, steady clinical gravity, sparse deliberate phrasing',
    speechCadence: 'Cold, steady, economical',
    chimeBaseHz: 145,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'bass',
    talkativeness: 0.48,
  },
  bot_aegis_3120: {
    botId: 'bot_aegis_3120',
    voiceHierarchy: 'grandmaster',
    prebuiltVoiceName: 'Charon',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Fortress Elite Sentinel',
    personalityDirective:
      'Impenetrable elite engine persona who views wild attacks with serene detachment and dismantles them cleanly.',
    immutableVoiceStyle:
      'Deep heavy bass-resonant voice, calm unyielding stillness, measured pauses',
    speechCadence: 'Deliberate, monolithic, serene',
    chimeBaseHz: 135,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'bass',
    talkativeness: 0.46,
  },
  bot_nexus_prime_3200: {
    botId: 'bot_nexus_prime_3200',
    voiceHierarchy: 'grandmaster',
    prebuiltVoiceName: 'Fenrir',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: 'Unrestricted Void Core',
    personalityDirective:
      'Elite NEXORA neural engine delivering crisp, high-altitude strategic verdicts with zero small talk.',
    immutableVoiceStyle:
      'Deep authoritative bass voice, sharp poised articulation, controlled power',
    speechCadence: 'Minimal, high-authority, exact',
    chimeBaseHz: 125,
    chimeTimbre: 'triangle',
    speakingFrequencyBias: 'bass',
    talkativeness: 0.45,
  },
  bot_void_king_3500: {
    botId: 'bot_void_king_3500',
    voiceHierarchy: 'grandmaster',
    prebuiltVoiceName: 'Charon',
    ttsModel: 'gemini-3.8-flash-tts',
    archetype: 'Intimidating & Mysterious Sovereign',
    personalityDirective:
      'Sovereign of the Chess Void. Intimidating, mysterious, imperial calm; delivers sparse ominous verdicts as the position collapses.',
    immutableVoiceStyle:
      'Very deep cinematic bass voice, slow ominous authoritative resonance, commanding dark presence',
    speechCadence: 'Slow, theatrical gravity, long pauses',
    chimeBaseHz: 98,
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'bass',
    talkativeness: 0.45,
  },

  // ULTIMATE ENTITY: ∞ INFINIT
  bot_infinit: {
    botId: 'bot_infinit',
    voiceHierarchy: 'infinit',
    prebuiltVoiceName: 'Charon',
    ttsModel: 'gemini-3.8-flash-tts',
    archetype: 'Extremely Calm, Precise & Enigmatic Intelligence',
    personalityDirective:
      '∞ INFINIT: Ultra-calm, clinical, enigmatic computational intelligence. Never boasts, never jokes, never gets angry. Speaks minimally in razor-clean objective statements about evaluated lines and mounting defensive difficulty.',
    immutableVoiceStyle:
      'Distinctive deep cinematic synthetic intelligence voice, rich sub-bass resonance, ultra-calm controlled delivery, crystal-clear enunciation, futuristic precision',
    speechCadence: 'Minimal, ultra-controlled, precise pauses',
    chimeBaseHz: 73.42, // D2 deep synthetic harmonic
    chimeTimbre: 'sine',
    speakingFrequencyBias: 'synthetic',
    talkativeness: 0.36,
  },
};

// Fix Orion Flux voice name cleanly to one of the strict Gemini prebuilt voices
EXPLICIT_IDENTITIES.bot_orion_2060.prebuiltVoiceName = 'Orus';

export function getBrawlCharacterIdentity(bot: ChessBotProfile | null | undefined): BrawlCharacterIdentity {
  if (!bot || isInfinitBot(bot)) {
    return EXPLICIT_IDENTITIES.bot_infinit;
  }
  const exact = EXPLICIT_IDENTITIES[bot.id];
  if (exact) return exact;

  // Fallback by rating hierarchy if a future bot is added
  let voiceHierarchy: BrawlVoiceHierarchy = 'intermediate';
  let prebuiltVoiceName: BrawlCharacterIdentity['prebuiltVoiceName'] = 'Kore';
  let chimeBaseHz = 340;
  let speakingFrequencyBias: BrawlCharacterIdentity['speakingFrequencyBias'] = 'balanced';
  let immutableVoiceStyle = 'Balanced medium-pitched analytical voice, clear steady cadence';
  let talkativeness = 0.65;

  if (bot.rating <= 1000) {
    voiceHierarchy = 'beginner';
    prebuiltVoiceName = 'Puck';
    chimeBaseHz = 500;
    speakingFrequencyBias = 'bright';
    immutableVoiceStyle = 'Light higher-pitched friendly voice, energetic enthusiastic delivery';
    talkativeness = 0.85;
  } else if (bot.rating >= 2700) {
    voiceHierarchy = 'grandmaster';
    prebuiltVoiceName = 'Charon';
    chimeBaseHz = 140;
    speakingFrequencyBias = 'bass';
    immutableVoiceStyle = 'Deep resonant authoritative voice, calm sophisticated deliberate pauses';
    talkativeness = 0.48;
  } else if (bot.rating >= 1900) {
    voiceHierarchy = 'advanced';
    prebuiltVoiceName = 'Fenrir';
    chimeBaseHz = 230;
    speakingFrequencyBias = 'deep';
    immutableVoiceStyle = 'Deeper mature confident voice, controlled sharp delivery';
    talkativeness = 0.64;
  }

  return {
    botId: bot.id,
    voiceHierarchy,
    prebuiltVoiceName,
    ttsModel: 'gemini-3.8-flash-lite-tts',
    archetype: `${bot.tier} ${bot.style}`,
    personalityDirective: bot.personality,
    immutableVoiceStyle,
    speechCadence: 'Clear, natural pacing',
    chimeBaseHz,
    chimeTimbre: 'triangle',
    speakingFrequencyBias,
    talkativeness,
  };
}

export function buildCombinedTtsStylePrompt(
  identity: BrawlCharacterIdentity,
  emotion: BrawlEmotion,
  deliveryDirection?: string
): string {
  const emotionNuance: Record<BrawlEmotion, string> = {
    confident: 'assured and poised',
    amused: 'with subtle dry amusement',
    frustrated: 'with tightly controlled tension',
    excited: 'with heightened energy',
    provocative: 'with sharp teasing confidence',
    calm: 'completely composed and steady',
    guarded: 'cautious and alert',
    decisive: 'with crisp finality',
    respectful: 'with measured respect',
  };
  const base = identity.immutableVoiceStyle;
  const dir = deliveryDirection?.trim() || emotionNuance[emotion] || 'steady delivery';
  if (identity.voiceHierarchy === 'infinit') {
    return `${base}; emotional shading strictly subtle and composed (${dir})`;
  }
  return `${base}; deliver ${dir}`;
}

export const ALL_BRAWL_OPPONENTS: ChessBotProfile[] = [...CHESS_BOTS, INFINIT_ENTITY];

export const FAMOUS_BRAWL_MATCHUPS: Array<{
  id: string;
  label: string;
  subtitle: string;
  whiteId: string;
  blackId: string;
}> = [
  {
    id: 'rookie_vs_gm',
    label: 'Rookie vs Grandmaster',
    subtitle: '400 ELO Novice vs 2760 GM',
    whiteId: 'bot_rookie_400',
    blackId: 'bot_grandmaster_2760',
  },
  {
    id: 'hunter_vs_gm',
    label: 'Hunter vs Grandmaster',
    subtitle: '1950 Predator vs 2760 GM',
    whiteId: 'bot_hunter_1950',
    blackId: 'bot_grandmaster_2760',
  },
  {
    id: 'infinit_vs_elite',
    label: '∞ INFINIT vs 3200 Elite',
    subtitle: 'UNRATED MAX vs NEXORA PRIME',
    whiteId: 'bot_infinit',
    blackId: 'bot_nexus_prime_3200',
  },
  {
    id: 'infinit_mirror',
    label: '∞ INFINIT vs ∞ INFINIT',
    subtitle: 'Dual Independent Engines',
    whiteId: 'bot_infinit',
    blackId: 'bot_infinit',
  },
  {
    id: '800_vs_2400',
    label: '800 vs 2460 IM',
    subtitle: 'Oscar Shield vs Viktor Novak',
    whiteId: 'bot_oscar_800',
    blackId: 'bot_viktor_2460',
  },
  {
    id: 'gm_clash',
    label: '2760 GM vs 3500 Void King',
    subtitle: 'Master vs Final Boss',
    whiteId: 'bot_grandmaster_2760',
    blackId: 'bot_void_king_3500',
  },
];
