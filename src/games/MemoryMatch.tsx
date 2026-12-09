import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { shuffleWithSeed } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

type DifficultyKey = 'easy' | 'medium' | 'hard' | 'expert';

const BEST_KEY = 'nexus_memory_best';

const DIFFICULTIES: Record<DifficultyKey, { label: string; cols: number; pairs: number; basePts: number }> = {
  easy: { label: 'Easy 4x3', cols: 4, pairs: 6, basePts: 100 },
  medium: { label: 'Classic 4x4', cols: 4, pairs: 8, basePts: 150 },
  hard: { label: 'Pro 6x4', cols: 6, pairs: 12, basePts: 220 },
  expert: { label: 'Expert 6x5', cols: 6, pairs: 15, basePts: 300 },
};

const SYMBOLS = [
  { id: 'bolt', label: '⚡', color: '#facc15' },
  { id: 'flame', label: '🔥', color: '#fb7185' },
  { id: 'gem', label: '💎', color: '#38bdf8' },
  { id: 'rocket', label: '🚀', color: '#a78bfa' },
  { id: 'crown', label: '👑', color: '#fbbf24' },
  { id: 'clover', label: '🍀', color: '#4ade80' },
  { id: 'star', label: '⭐', color: '#fde047' },
  { id: 'target', label: '🎯', color: '#f43f5e' },
  { id: 'planet', label: '🪐', color: '#818cf8' },
  { id: 'trophy', label: '🏆', color: '#f59e0b' },
  { id: 'anchor', label: '⚓', color: '#22d3ee' },
  { id: 'magnet', label: '🧲', color: '#ef4444' },
  { id: 'compass', label: '🧭', color: '#34d399' },
  { id: 'crystal', label: '🔮', color: '#c084fc' },
  { id: 'prism', label: '💠', color: '#60a5fa' },
];

interface CardItem {
  uid: number;
  symbolId: string;
  glyph: string;
  color: string;
  matched: boolean;
}

function createDeck(pairs: number, seed?: number): CardItem[] {
  const chosen = SYMBOLS.slice(0, pairs);
  const deck: CardItem[] = [];
  let uid = 0;
  for (const sym of chosen) {
    deck.push({ uid: uid++, symbolId: sym.id, glyph: sym.label, color: sym.color, matched: false });
    deck.push({ uid: uid++, symbolId: sym.id, glyph: sym.label, color: sym.color, matched: false });
  }
  if (typeof seed === 'number') {
    return shuffleWithSeed(deck, seed);
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function MemoryMatch({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const [difficulty, setDifficulty] = useState<DifficultyKey>('medium');
  const [cards, setCards] = useState<CardItem[]>(() =>
    createDeck(DIFFICULTIES.medium.pairs, multiplayer?.matchSeed)
  );
  const [flipped, setFlipped] = useState<number[]>([]);
  const [locked, setLocked] = useState(false);
  const [moves, setMoves] = useState(0);
  const [streak, setStreak] = useState(0);
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => {
    try {
      return Number(localStorage.getItem(BEST_KEY) || '0') || 0;
    } catch {
      return 0;
    }
  });
  const [seconds, setSeconds] = useState(0);
  const [started, setStarted] = useState(false);
  const [won, setWon] = useState(false);

  const flipTimerRef = useRef<number | null>(null);
  const cfg = DIFFICULTIES[difficulty];

  function clearFlipTimer() {
    if (flipTimerRef.current !== null) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
  }

  useEffect(() => {
    return () => clearFlipTimer();
  }, []);

  function startNewGame(diff: DifficultyKey = difficulty) {
    clearFlipTimer();
    setDifficulty(diff);
    setCards(createDeck(DIFFICULTIES[diff].pairs, multiplayer?.matchSeed));
    setFlipped([]);
    setLocked(false);
    setMoves(0);
    setStreak(0);
    setScore(0);
    setSeconds(0);
    setStarted(false);
    setWon(false);
  }

  useEffect(() => {
    if (multiplayer) {
      startNewGame('medium');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  useEffect(() => {
    if (!started || won || paused) return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [started, won, paused]);

  function handleCardClick(index: number) {
    if (paused || locked || won) return;
    if (flipped.includes(index) || cards[index].matched) return;
    if (!started) setStarted(true);

    arcadeAudio.playFlip();
    const nextFlipped = [...flipped, index];
    setFlipped(nextFlipped);

    if (nextFlipped.length === 2) {
      const [a, b] = nextFlipped;
      setMoves((m) => m + 1);
      setLocked(true);

      if (cards[a].symbolId === cards[b].symbolId) {
        const nextStreak = streak + 1;
        const pts = cfg.basePts + nextStreak * 40;
        const nextScore = score + pts;
        setStreak(nextStreak);
        setScore(nextScore);
        arcadeAudio.playCombo(nextStreak);
        if (multiplayer) {
          multiplayer.reportScore(nextScore, false);
        }

        clearFlipTimer();
        flipTimerRef.current = window.setTimeout(() => {
          flipTimerRef.current = null;
          setCards((prev) => {
            const updated = prev.map((c, idx) =>
              idx === a || idx === b ? { ...c, matched: true } : c
            );
            const donePairs = updated.filter((c) => c.matched).length / 2;
            if (multiplayer) {
              multiplayer.sendGameEvent({
                kind: 'progress',
                detail: `${donePairs}/${cfg.pairs} pairs`,
              });
            }
            if (updated.every((c) => c.matched)) {
              const timeBonus = Math.max(0, cfg.pairs * 25 - seconds * 3);
              const finalScore = nextScore + timeBonus;
              setScore(finalScore);
              setBest((prevBest) => {
                const nb = Math.max(prevBest, finalScore);
                try {
                  localStorage.setItem(BEST_KEY, String(nb));
                } catch {
                  // ignore
                }
                return nb;
              });
              setWon(true);
              arcadeAudio.playWin();
              onScoreSubmit?.(finalScore, seconds * 1000);
            }
            return updated;
          });
          setFlipped([]);
          setLocked(false);
        }, 320);
      } else {
        setStreak(0);
        clearFlipTimer();
        flipTimerRef.current = window.setTimeout(() => {
          flipTimerRef.current = null;
          setFlipped([]);
          setLocked(false);
        }, 720);
      }
    }
  }

  const matchedCount = cards.filter((c) => c.matched).length / 2;

  return (
    <div className="flex flex-col items-center gap-4 w-full max-w-[680px] mx-auto select-none">
      <div className="flex flex-wrap items-center justify-between w-full gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(DIFFICULTIES) as DifficultyKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => startNewGame(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                difficulty === key
                  ? 'bg-cyan-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {DIFFICULTIES[key].label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-amber-300 tabular-nums">Best: {best}</span>
          <button
            type="button"
            onClick={() => startNewGame(difficulty)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restart
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 w-full gap-2 rounded-xl bg-slate-900/90 border border-white/10 p-3 text-center">
        <div>
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Pairs</div>
          <div className="font-mono text-base font-bold text-white tabular-nums">
            {matchedCount}/{cfg.pairs}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Moves · Time</div>
          <div className="font-mono text-base font-bold text-cyan-300 tabular-nums">{moves} · {seconds}s</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Streak</div>
          <div className="font-mono text-base font-bold text-amber-300 tabular-nums">{streak}x</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Score</div>
          <div className="font-mono text-base font-bold text-emerald-400 tabular-nums">{score}</div>
        </div>
      </div>

      <div className="relative w-full">
        <div
          className={`grid gap-2.5 w-full transition-opacity ${paused ? 'opacity-10' : 'opacity-100'}`}
          style={{ gridTemplateColumns: `repeat(${cfg.cols}, minmax(0, 1fr))` }}
        >
          {cards.map((card, index) => {
            const isOpen = !paused && (flipped.includes(index) || card.matched);
            return (
              <button
                key={card.uid}
                type="button"
                onClick={() => handleCardClick(index)}
                aria-label={isOpen ? `Card ${card.symbolId}` : `Hidden card ${index + 1}`}
                className={`aspect-square rounded-xl border text-3xl sm:text-4xl flex items-center justify-center transition-all duration-200 ${
                  card.matched
                    ? 'bg-emerald-500/15 border-emerald-400/50 scale-[0.97] shadow-[0_0_16px_rgba(16,185,129,0.16)]'
                    : isOpen
                      ? 'bg-slate-800 border-cyan-400 shadow-lg shadow-cyan-500/20 scale-[1.03]'
                      : 'bg-gradient-to-br from-indigo-950 via-slate-900 to-slate-950 border-white/10 hover:border-cyan-400/50 hover:-translate-y-0.5'
                }`}
              >
                {isOpen ? (
                  <span style={{ filter: `drop-shadow(0 0 10px ${card.color}70)` }}>{card.glyph}</span>
                ) : (
                  <span className="text-lg font-display font-bold text-indigo-400/50">N</span>
                )}
              </button>
            );
          })}
        </div>

        {won && (
          <div className="mt-4 rounded-xl border border-emerald-400/40 bg-emerald-950/60 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Sparkles className="h-6 w-6 text-amber-300 shrink-0" />
              <div>
                <div className="font-display text-lg font-bold text-white">Board Cleared!</div>
                <div className="text-xs text-slate-300 font-mono tabular-nums">
                  {moves} moves in {seconds}s · Final Score {score}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => startNewGame(difficulty)}
              className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-4 py-2 text-sm"
            >
              Play Again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
