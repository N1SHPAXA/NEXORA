import { apiRequest } from '../services/api';
import {
  buildCombinedTtsStylePrompt,
  getBrawlCharacterIdentity,
} from '../data/brawlPersonalities';
import { formatBotRating, isInfinitBot } from '../data/chessBots';
import type {
  BrawlEmotion,
  ChessBotProfile,
} from '../types/chess';

const clientTtsObjectUrlCache = new Map<string, string>();
const MAX_CLIENT_TTS_URLS = 80;

function cacheObjectUrl(key: string, url: string) {
  if (clientTtsObjectUrlCache.has(key)) {
    const old = clientTtsObjectUrlCache.get(key);
    if (old && old !== url) URL.revokeObjectURL(old);
    clientTtsObjectUrlCache.delete(key);
  }
  clientTtsObjectUrlCache.set(key, url);
  while (clientTtsObjectUrlCache.size > MAX_CLIENT_TTS_URLS) {
    const oldestKey = clientTtsObjectUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldUrl = clientTtsObjectUrlCache.get(oldestKey);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    clientTtsObjectUrlCache.delete(oldestKey);
  }
}

function base64ToWavObjectUrl(base64: string, mimeType = 'audio/wav'): string {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

export interface GeneratedDialogueResult {
  text: string;
  emotion: BrawlEmotion;
  deliveryDirection: string;
  model: string;
}

export async function generateDynamicBrawlDialogue(params: {
  speakerBot: ChessBotProfile;
  opponentBot: ChessBotProfile;
  speakerColor: 'w' | 'b';
  moverColor: 'w' | 'b';
  ply: number;
  moveSan: string;
  evalBeforeLabel: string;
  evalAfterLabel: string;
  materialSummary: string;
  speakerStanding: string;
  phase: 'opening' | 'middlegame' | 'endgame' | 'checkmate' | 'draw';
  recentMoves: string;
  eventTags: string[];
  conversationHistory: Array<{
    speakerName: string;
    emotion: string;
    text: string;
  }>;
}): Promise<GeneratedDialogueResult> {
  const speakerId = getBrawlCharacterIdentity(params.speakerBot);
  const opponentId = getBrawlCharacterIdentity(params.opponentBot);

  const res = await apiRequest<{ dialogue: GeneratedDialogueResult }>('/api/chess/brawl/dialogue', {
    method: 'POST',
    body: JSON.stringify({
      speaker: {
        name: params.speakerBot.name,
        ratingLabel: formatBotRating(params.speakerBot),
        tier: params.speakerBot.tier,
        archetype: speakerId.archetype,
        personalityDirective: speakerId.personalityDirective,
        speechCadence: speakerId.speechCadence,
        isInfinit: isInfinitBot(params.speakerBot),
      },
      opponent: {
        name: params.opponentBot.name,
        ratingLabel: formatBotRating(params.opponentBot),
        archetype: opponentId.archetype,
      },
      gameContext: {
        ply: params.ply,
        moveSan: params.moveSan,
        moverColor: params.moverColor,
        speakerColor: params.speakerColor,
        evalBeforeLabel: params.evalBeforeLabel,
        evalAfterLabel: params.evalAfterLabel,
        materialSummary: params.materialSummary,
        speakerStanding: params.speakerStanding,
        phase: params.phase,
        recentMoves: params.recentMoves,
        eventTags: params.eventTags,
      },
      conversationHistory: params.conversationHistory.slice(-12),
    }),
  });

  return res.dialogue;
}

export async function generateBrawlLiveCommentary(params: {
  whiteName: string;
  blackName: string;
  moveSan: string;
  ply: number;
  fen: string;
  evalBeforeLabel: string;
  evalAfterLabel: string;
  bestLineSan: string;
  eventTags: string[];
}): Promise<{ headline: string; commentary: string; model: string }> {
  const res = await apiRequest<{ entry: { headline: string; commentary: string; model: string } }>(
    '/api/chess/brawl/commentary',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
  return res.entry;
}

export async function synthesizeCharacterVoice(params: {
  bot: ChessBotProfile;
  text: string;
  emotion: BrawlEmotion;
  deliveryDirection?: string;
}): Promise<string> {
  const identity = getBrawlCharacterIdentity(params.bot);
  const stylePrompt = buildCombinedTtsStylePrompt(
    identity,
    params.emotion,
    params.deliveryDirection
  );
  const cacheKey = `${identity.ttsModel}|${identity.botId}|${identity.prebuiltVoiceName}|${stylePrompt.toLowerCase()}|${params.text}`;
  const cachedUrl = clientTtsObjectUrlCache.get(cacheKey);
  if (cachedUrl) {
    return cachedUrl;
  }

  const res = await apiRequest<{
    audioBase64: string;
    mimeType: string;
  }>('/api/chess/brawl/tts', {
    method: 'POST',
    body: JSON.stringify({
      text: params.text,
      voiceName: identity.prebuiltVoiceName,
      stylePrompt,
      botId: identity.botId,
      ttsModel: identity.ttsModel,
    }),
  });

  const url = base64ToWavObjectUrl(res.audioBase64, res.mimeType || 'audio/wav');
  cacheObjectUrl(cacheKey, url);
  return url;
}
