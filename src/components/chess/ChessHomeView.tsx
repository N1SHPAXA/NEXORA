import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  ChevronRight,
  Clock,
  Crown,
  Download,
  FlaskConical,
  Globe,
  History,
  Infinity as InfinityIcon,
  Laptop,
  Microscope,
  Palette,
  Play,
  Puzzle,
  Shield,
  Smartphone,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import { createInitialChessState } from '../../engine/chessEngine';
import { arcadeAudio } from '../../engine/arcadeAudio';
import { INFINIT_ENTITY, getFinalBossBot } from '../../data/chessBots';
import { useChessPreferences } from '../../services/chessPreferences';
import { toggleBrawlActive, useBrawlSettings } from '../../services/brawlPreferences';
import { TIME_CONTROLS, type ChessBotProfile } from '../../types/chess';
import { CHESS_VOID_HERO_IMAGE } from '../GameThumbnail';
import { BotAvatarSvg } from './BotAvatarSvg';
import { ChessBoardView } from './ChessBoardView';
import { InfinitEmblemSvg } from './InfinitEmblemSvg';

interface Props {
  onNavigate: (view: 'bots' | 'custom-board' | 'chess-void' | 'analysis' | 'infinit-analysis' | 'engine-brawl' | 'history' | 'customize' | 'puzzles' | 'openings' | 'leaderboard') => void;
  onLaunchPlay: (options?: {
    mode?: 'solo' | 'multiplayer';
    timeControlId?: string;
    bot?: ChessBotProfile | null;
    playerColor?: 'w' | 'b';
    autoStart?: boolean;
  }) => void;
  onOpenChessModal?: (section?: 'overview' | 'infinit') => void;
}

export function ChessHomeView({ onNavigate, onLaunchPlay, onOpenChessModal }: Props) {
  const chessPrefs = useChessPreferences();
  const brawlSettings = useBrawlSettings();
  const previewBoardState = useMemo(() => createInitialChessState(), []);
  const finalBoss = useMemo(() => getFinalBossBot(), []);
  const heroRef = useRef<HTMLElement | null>(null);
  const heroRafRef = useRef<number | null>(null);
  const [downloadMeta, setDownloadMeta] = useState<{
    installerSizeBytes: number;
    portableSizeBytes: number;
    installerAvailable: boolean;
    portableAvailable: boolean;
  }>({
    installerSizeBytes: 120641790,
    portableSizeBytes: 120595837,
    installerAvailable: true,
    portableAvailable: true,
  });

  useEffect(() => {
    let active = true;
    fetch('/api/brawl/platforms')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.downloads) return;
        setDownloadMeta({
          installerSizeBytes: Number(data.downloads.windowsInstaller?.sizeBytes) || 0,
          portableSizeBytes: Number(data.downloads.windowsPortable?.sizeBytes) || 0,
          installerAvailable: Boolean(data.downloads.windowsInstaller?.available),
          portableAvailable: Boolean(data.downloads.windowsPortable?.available),
        });
      })
      .catch(() => {
        // retain static verified fallback metadata
      });
    return () => {
      active = false;
    };
  }, []);

  const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  function handleHeroPointerMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse' || !heroRef.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = heroRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    if (heroRafRef.current !== null) cancelAnimationFrame(heroRafRef.current);
    heroRafRef.current = requestAnimationFrame(() => {
      if (!heroRef.current) return;
      heroRef.current.style.setProperty('--hero-px', `${(nx * -12).toFixed(2)}px`);
      heroRef.current.style.setProperty('--hero-py', `${(ny * -8).toFixed(2)}px`);
    });
  }

  function handleHeroPointerLeave() {
    if (heroRafRef.current !== null) cancelAnimationFrame(heroRafRef.current);
    if (!heroRef.current) return;
    heroRef.current.style.setProperty('--hero-px', '0px');
    heroRef.current.style.setProperty('--hero-py', '0px');
  }

  return (
    <div className="animate-panel-enter space-y-10">
      {/* CHESS WORLD Hero Stage */}
      <section
        ref={heroRef}
        onPointerMove={handleHeroPointerMove}
        onPointerLeave={handleHeroPointerLeave}
        className="relative overflow-hidden rounded-3xl border border-violet-400/20 bg-[#0D101B] shadow-[0_24px_64px_-24px_rgba(124,58,237,0.45)]"
      >
        <div
          aria-hidden="true"
          style={{
            transform: 'translate3d(var(--hero-px, 0px), var(--hero-py, 0px), 0) scale(1.04)',
            transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
          className="pointer-events-none absolute inset-0"
        >
          <img
            src={CHESS_VOID_HERO_IMAGE}
            alt="CHESS VOID Dimension"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover opacity-35"
          />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_80%_at_80%_25%,rgba(124,58,237,0.34),transparent_65%),radial-gradient(ellipse_55%_65%_at_20%_85%,rgba(6,182,212,0.22),transparent_65%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#070910] via-[#070910]/90 to-[#070910]/45"
        />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-8 items-center px-6 py-10 sm:px-10 sm:py-12">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider uppercase text-cyan-300">
              <Sparkles className="h-3.5 w-3.5 text-violet-400" />
              <span>CHESS WORLD · CHESS VOID</span>
            </div>
            <h1 className="mt-2.5 font-display text-4xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.05]">
              Command the{' '}
              <span className="bg-gradient-to-r from-violet-300 via-indigo-300 to-cyan-300 bg-clip-text text-transparent">
                CHESS VOID
              </span>
            </h1>
            <p className="mt-3.5 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
              Battle calibrated Stockfish engines from 400 ELO to the 3500 ELO Void King, sculpt custom armies in the Custom Board Lab, rewind any move with unlimited takebacks, and review every variation.
            </p>

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onMouseEnter={() => arcadeAudio.playHover()}
                onClick={() => onNavigate('chess-void')}
                className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-600 hover:from-violet-500 hover:via-indigo-500 hover:to-cyan-500 px-5 py-3 text-sm font-bold text-white shadow-[0_12px_28px_-8px_rgba(124,58,237,0.75)] whitespace-nowrap"
              >
                <Crown className="h-4 w-4" />
                <span>Enter Chess Void</span>
              </button>
              <button
                type="button"
                onMouseEnter={() => arcadeAudio.playHover()}
                onClick={() => (onOpenChessModal ? onOpenChessModal('overview') : onNavigate('bots'))}
                className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-[#101320]/90 hover:border-violet-400/50 hover:bg-[#171C30] px-5 py-3 text-sm font-bold text-white whitespace-nowrap"
              >
                <Bot className="h-4 w-4 text-violet-300" />
                <span>AI Challenge Modal (400–∞)</span>
              </button>
              <button
                type="button"
                onMouseEnter={() => arcadeAudio.playHover()}
                onClick={() => onNavigate('custom-board')}
                className="inline-flex items-center gap-2 rounded-xl border border-cyan-400/35 bg-cyan-500/15 hover:bg-cyan-500/25 px-4 py-3 text-sm font-bold text-cyan-200 whitespace-nowrap"
              >
                <FlaskConical className="h-4 w-4" />
                <span>Custom Board Lab</span>
              </button>
              <button
                type="button"
                onMouseEnter={() => arcadeAudio.playHover()}
                onClick={() => onNavigate('engine-brawl')}
                className="inline-flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-4 py-3 text-sm font-bold text-amber-200 whitespace-nowrap"
              >
                <Swords className="h-4 w-4" />
                <span>Engine DEATHBATTEL</span>
              </button>
              <button
                type="button"
                onMouseEnter={() => arcadeAudio.playHover()}
                onClick={() => onLaunchPlay({ mode: 'multiplayer' })}
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 px-4 py-3 text-sm font-bold text-emerald-200 whitespace-nowrap"
              >
                <Globe className="h-4 w-4" />
                <span>Online Match</span>
              </button>
              <button
                type="button"
                onMouseEnter={() => arcadeAudio.playHover()}
                onClick={() => {
                  arcadeAudio.playClick();
                  toggleBrawlActive();
                }}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold whitespace-nowrap ${
                  brawlSettings.active
                    ? 'border-violet-400 bg-violet-600/30 text-white shadow-[0_0_20px_-4px_rgba(139,92,246,0.75)]'
                    : 'border-violet-400/35 bg-violet-500/12 text-violet-200 hover:bg-violet-500/25'
                }`}
              >
                <Sparkles className="h-4 w-4" />
                <span>Brawl</span>
              </button>
            </div>
          </div>

          {/* Live Board Preview Card */}
          <div
            onClick={() => onNavigate('customize')}
            className="hidden lg:block group text-left rounded-2xl border border-white/15 bg-[#101320]/85 p-3 hover:border-violet-400/50 transition-all cursor-pointer"
          >
            <ChessBoardView
              gameState={previewBoardState}
              config={chessPrefs}
              orientation="w"
              interactive={false}
              maxWidthClass="max-w-[330px]"
            />
            <div className="mt-2.5 flex items-center justify-between px-1 text-xs">
              <span className="font-semibold text-slate-300 group-hover:text-white">
                Active Void Board
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-violet-300 group-hover:text-violet-200">
                <span>Board Settings</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* THE ULTIMATE ENTITY — ∞ INFINIT Spotlight */}
      <section className="relative overflow-hidden rounded-3xl border border-violet-400/60 bg-[#040409] p-5 sm:p-6 shadow-[0_24px_70px_-24px_rgba(139,92,246,0.65)] flex flex-wrap items-center justify-between gap-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_70%_at_15%_50%,rgba(124,58,237,0.26),transparent_65%),radial-gradient(ellipse_45%_60%_at_90%_20%,rgba(168,85,247,0.18),transparent_65%)]"
        />
        <div className="relative z-10 flex items-center gap-4 min-w-0">
          <InfinitEmblemSvg className="w-16 h-16 sm:w-20 sm:h-20 shrink-0" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-bold uppercase tracking-widest text-violet-300">
              <InfinityIcon className="h-3.5 w-3.5" />
              <span>THE ULTIMATE ENTITY</span>
              <span className="text-slate-600">·</span>
              <span className="text-emerald-300">Status: ACTIVE</span>
              <span className="text-slate-600">·</span>
              <span className="text-white">UNRATED — MAXIMUM ENGINE STRENGTH</span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              ∞ INFINIT · <span className="text-violet-300">{INFINIT_ENTITY.subtitle}</span>
            </h2>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              {INFINIT_ENTITY.personality}
            </p>
          </div>
        </div>
        <div className="relative z-10 flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              onOpenChessModal
                ? onOpenChessModal('infinit')
                : onLaunchPlay({
                    mode: 'solo',
                    bot: INFINIT_ENTITY,
                    playerColor: 'w',
                    timeControlId: '10+0',
                    autoStart: true,
                  })
            }
            className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-purple-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 px-5 py-3 text-xs font-extrabold uppercase tracking-wider text-white shadow-[0_10px_28px_-6px_rgba(139,92,246,0.75)] whitespace-nowrap"
          >
            <InfinityIcon className="h-4 w-4" />
            <span>Enter ∞ INFINIT</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('infinit-analysis')}
            className="inline-flex items-center gap-2 rounded-xl border border-violet-400/40 bg-black/50 hover:border-violet-300 px-4 py-3 text-xs font-bold text-violet-200 whitespace-nowrap"
          >
            <Microscope className="h-4 w-4" />
            <span>INFINIT Analysis</span>
          </button>
        </div>
      </section>

      {/* Final Boss Spotlight */}
      <section className="relative overflow-hidden rounded-2xl border border-violet-400/35 bg-gradient-to-r from-[#120D24] via-[#0F1528] to-[#0B1722] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <BotAvatarSvg bot={finalBoss} className="w-16 h-16 shrink-0" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono uppercase tracking-wider text-amber-300">
              <span>♛ THE FINAL BOSS</span>
              <span className="text-slate-500">·</span>
              <span>{finalBoss.rating} ELO (Approx.)</span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-extrabold text-white">
              {finalBoss.name}
            </h2>
            <p className="text-xs text-slate-300 max-w-2xl">
              {finalBoss.personality}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            onLaunchPlay({
              mode: 'solo',
              bot: finalBoss,
              playerColor: 'w',
              timeControlId: '10+0',
              autoStart: true,
            })
          }
          className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 px-5 py-3 text-xs font-bold text-white whitespace-nowrap shrink-0"
        >
          <Play className="h-4 w-4 fill-white" />
          <span>Challenge THE VOID KING</span>
        </button>
      </section>

      {/* Quick Play Time Controls */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
              Quick Play Time Controls
            </h2>
            <p className="text-xs text-slate-400">
              Start an instant Bullet, Blitz, Rapid, or Classical match in CHESS VOID
            </p>
          </div>
          <button
            type="button"
            onClick={() => onLaunchPlay({ mode: 'multiplayer' })}
            className="text-xs font-semibold text-violet-300 hover:text-violet-200"
          >
            Open Online Lobby →
          </button>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2.5">
          {TIME_CONTROLS.map((tc) => (
            <button
              key={tc.id}
              type="button"
              onClick={() => onLaunchPlay({ mode: 'solo', timeControlId: tc.id })}
              className="group rounded-2xl border border-white/10 bg-[#101320] hover:border-violet-400/55 hover:bg-violet-500/12 p-3.5 text-left transition-all"
            >
              <div className="flex items-center justify-between">
                <Clock className="h-3.5 w-3.5 text-violet-400 group-hover:text-violet-300" />
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {tc.category}
                </span>
              </div>
              <div className="mt-2 font-mono text-lg font-extrabold text-white tabular-nums">
                {tc.label}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* CHESS WORLD Core Systems */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[
          {
            title: 'Play Bots (400–3500 ELO)',
            desc: '9 calibrated Stockfish strength tiers from THE ROOKIE to ♛ THE VOID KING with unlimited takebacks.',
            icon: Bot,
            cta: 'Open Bot Roster',
            action: () => onNavigate('bots'),
          },
          {
            title: 'Custom Board Lab',
            desc: 'Drag and drop pieces anywhere, build Queen armies, swap colors, save setups, and battle bots in Experimental Mode.',
            icon: FlaskConical,
            cta: 'Open Custom Board Lab',
            action: () => onNavigate('custom-board'),
          },
          {
            title: 'Chess Void Arena',
            desc: 'Distraction-free atmospheric dark arena with ambient Void soundscape, custom boards, and smooth drag-and-drop.',
            icon: Crown,
            cta: 'Enter Chess Void',
            action: () => onNavigate('chess-void'),
          },
          {
            title: 'ENGINE DEATHBATTEL (AI vs AI)',
            desc: 'Pit any two engines or ∞ INFINIT against each other with dynamic AI banter, tiered character voices, live commentary, and brackets.',
            icon: Swords,
            cta: 'Enter Engine DEATHBATTEL',
            action: () => onNavigate('engine-brawl'),
          },
          {
            title: 'INFINIT Analysis Mode',
            desc: 'Full-power Stockfish 17.1 WASM multithreaded deep engine lab with configurable threads, hash, WDL, Multi-PV arrows, and optional AI coaching.',
            icon: InfinityIcon,
            cta: 'Launch INFINIT Analysis',
            action: () => onNavigate('infinit-analysis'),
          },
          {
            title: 'Standard Analysis Lab',
            desc: 'Multi-PV Stockfish evaluation bar, tactical arrows, Brilliant (!!) move detection, and non-destructive variation lines.',
            icon: Microscope,
            cta: 'Open Analysis Lab',
            action: () => onNavigate('analysis'),
          },
          {
            title: 'Game History & Mastery',
            desc: 'Review completed games, bots defeated, saved bookmarks, custom board presets, and PGN exports.',
            icon: History,
            cta: 'View Game History',
            action: () => onNavigate('history'),
          },
          {
            title: 'Visual Studio & Settings',
            desc: '11 board surfaces, 8 SVG piece sets, capture flashes, coordinate overlays, and Void audio controls.',
            icon: Palette,
            cta: 'Open Settings',
            action: () => onNavigate('customize'),
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.title}
              type="button"
              onClick={card.action}
              className="group rounded-2xl border border-white/10 bg-[#101320] hover:border-violet-400/45 p-5 text-left flex flex-col justify-between gap-4 transition-all"
            >
              <div className="space-y-2">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-500/15 text-violet-300">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-bold text-white">{card.title}</h3>
                <p className="text-xs text-slate-400 leading-relaxed">{card.desc}</p>
              </div>
              <div className="inline-flex items-center gap-1 text-xs font-bold text-violet-300 group-hover:text-violet-200">
                <span>{card.cta}</span>
                <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>
          );
        })}
      </section>

      {/* Secondary Training & Competitive Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Online Ranked & Rooms', sub: 'Real-time PvP matchmaking', icon: Shield, action: () => onLaunchPlay({ mode: 'multiplayer' }) },
          { label: 'Tactical Puzzles', sub: 'Sharpen mating vision', icon: Puzzle, action: () => onNavigate('puzzles') },
          { label: 'Opening Explorer', sub: 'ECO repertoire lines', icon: BookOpen, action: () => onNavigate('openings') },
          { label: 'Void Leaderboard', sub: 'Global rating standings', icon: Trophy, action: () => onNavigate('leaderboard') },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              className="rounded-xl border border-white/10 bg-[#0A0D16] hover:border-violet-400/40 px-4 py-3 text-left flex items-center gap-3 transition-colors"
            >
              <Icon className="h-4 w-4 text-cyan-300 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">{item.label}</div>
                <div className="text-[11px] text-slate-400 truncate">{item.sub}</div>
              </div>
            </button>
          );
        })}
      </section>

      {/* BRAWL Standalone Downloads Section */}
      <section id="brawl-downloads" className="rounded-3xl border border-violet-500/25 bg-[#090712] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono uppercase tracking-wider text-violet-300">
              <span>DOWNLOADS</span>
              <span className="text-slate-600">·</span>
              <span>STANDALONE BRAWL APPS</span>
            </div>
            <h2 className="mt-1 font-display text-lg sm:text-xl font-bold text-white">
              Download NEXUS BRAWL for Windows, Android, iOS &amp; Browsers
            </h2>
            <p className="mt-1 text-xs text-slate-400 max-w-3xl">
              Windows builds bundle the local Stockfish 17.1 WASM engine, 25 NEXUS bot profiles, and shared chess core—running completely independently without Node.js or an open browser.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              arcadeAudio.playClick();
              toggleBrawlActive();
            }}
            className={`inline-flex items-center gap-2 min-h-[44px] rounded-xl border px-4 py-2.5 text-xs font-bold whitespace-nowrap ${
              brawlSettings.active
                ? 'border-violet-400 bg-violet-600/30 text-white'
                : 'border-violet-400/40 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span>{brawlSettings.active ? 'Web BRAWL Active' : 'Launch Web BRAWL'}</span>
          </button>
        </div>

        {/* Primary Finished Windows Executables */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <a
            href="/api/brawl/download/windows-installer.exe"
            download="NEXUS-BRAWL-Setup-2.3.0-x64.exe"
            className="group min-h-[68px] rounded-2xl border border-violet-400/40 bg-gradient-to-r from-violet-600/20 via-[#120E24] to-sky-500/15 hover:border-violet-300 px-4 py-4 flex items-center justify-between gap-3 transition-colors"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-violet-500/20 border border-violet-400/30 flex items-center justify-center shrink-0">
                <Laptop className="h-5 w-5 text-violet-200" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">
                  Download for Windows (.exe Installer)
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEXUS-BRAWL-Setup-2.3.0-x64.exe ·{' '}
                  {downloadMeta.installerAvailable ? formatMb(downloadMeta.installerSizeBytes) : 'Unavailable'}{' '}
                  · Start Menu &amp; Uninstaller
                </div>
              </div>
            </div>
            <Download className="h-5 w-5 text-violet-200 group-hover:text-white shrink-0" />
          </a>

          <a
            href="/api/brawl/download/windows-portable.exe"
            download="NEXUS-BRAWL-Portable-2.3.0-x64.exe"
            className="group min-h-[68px] rounded-2xl border border-cyan-400/30 bg-[#100D1D] hover:border-cyan-300/60 px-4 py-4 flex items-center justify-between gap-3 transition-colors"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-cyan-500/15 border border-cyan-400/25 flex items-center justify-center shrink-0">
                <Laptop className="h-5 w-5 text-cyan-200" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">
                  Windows Portable (.exe)
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEXUS-BRAWL-Portable-2.3.0-x64.exe ·{' '}
                  {downloadMeta.portableAvailable ? formatMb(downloadMeta.portableSizeBytes) : 'Unavailable'}{' '}
                  · Standalone No-Install Launch
                </div>
              </div>
            </div>
            <Download className="h-5 w-5 text-cyan-200 group-hover:text-white shrink-0" />
          </a>
        </div>

        {/* Source Kits & Browser Extension */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              title: 'Browser Extension (.zip)',
              meta: 'Chrome · Edge · Chess.com',
              href: '/api/brawl/extension-bundle.zip',
              icon: Globe,
            },
            {
              title: 'Android Studio Project (.zip)',
              meta: 'Kotlin Source · Build APK with SDK 34',
              href: '/api/brawl/android-bundle.zip',
              icon: Smartphone,
            },
            {
              title: 'iPhone & iPad Kit (.zip)',
              meta: 'XcodeGen Source · Safari & PiP',
              href: '/api/brawl/ios-bundle.zip',
              icon: Smartphone,
            },
            {
              title: 'Windows Source Kit (.zip)',
              meta: 'Electron Source · Developers',
              href: '/api/brawl/windows-bundle.zip',
              icon: Laptop,
            },
          ].map((pkg) => {
            const PkgIcon = pkg.icon;
            return (
              <a
                key={pkg.title}
                href={pkg.href}
                download
                className="group min-h-[56px] rounded-2xl border border-white/10 bg-[#100D1D] hover:border-violet-400/50 px-4 py-3.5 flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <PkgIcon className="h-4 w-4 text-violet-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{pkg.title}</div>
                    <div className="text-[11px] text-slate-400 truncate">{pkg.meta}</div>
                  </div>
                </div>
                <Download className="h-4 w-4 text-violet-300 group-hover:text-white shrink-0" />
              </a>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          Note: Android APK and iOS IPA packages require Android Studio (JDK 17 + Android SDK API 34) or macOS Xcode respectively, as mobile SDK compilers are not available on this Linux server. Both Windows x64 executables above are pre-built and ready to run directly.
        </p>
      </section>
    </div>
  );
}
