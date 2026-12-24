import { useEffect, useRef } from 'react';
import { ArrowRight, Coins, Download, LogIn, ShieldCheck, Sparkles, UserPlus, Users } from 'lucide-react';
import nexusHeroImg from '../assets/images/nexus_universe_hero_1796981021969.jpg';
import chessPortalImg from '../assets/images/chess_brawl_portal_1796981022218.jpg';
import { arcadeAudio } from '../engine/arcadeAudio';
import { NexusLogo } from './NexusLogo';
import type { UserProfile } from '../types';

interface Props {
  user: UserProfile | null;
  onEnterChessWorld: () => void;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onOpenWallet: () => void;
  onOpenFriends: () => void;
  onOpenAccount: () => void;
  onOpenDownload: () => void;
  hideDownloadCta?: boolean;
}

export function NexusLandingView({
  user,
  onEnterChessWorld,
  onOpenAuth,
  onOpenWallet,
  onOpenFriends,
  onOpenAccount,
  onOpenDownload,
  hideDownloadCta = false,
}: Props) {
  const heroRef = useRef<HTMLElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  function handlePointerMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse' || !heroRef.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = heroRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (!heroRef.current) return;
      heroRef.current.style.setProperty('--nx-px', `${(nx * -14).toFixed(2)}px`);
      heroRef.current.style.setProperty('--nx-py', `${(ny * -10).toFixed(2)}px`);
    });
  }

  function handlePointerLeave() {
    if (!heroRef.current) return;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    heroRef.current.style.setProperty('--nx-px', '0px');
    heroRef.current.style.setProperty('--nx-py', '0px');
  }

  return (
    <div className="animate-panel-enter space-y-12 pb-8">
      {/* Primary NEXORA Multi-Gaming Universe Hero — Zero chess elements */}
      <section
        ref={heroRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#0A0D18] shadow-[0_30px_90px_-30px_rgba(79,70,229,0.55)]"
      >
        <div
          aria-hidden="true"
          style={{
            transform: 'translate3d(var(--nx-px, 0px), var(--nx-py, 0px), 0) scale(1.05)',
            transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
          className="pointer-events-none absolute inset-0"
        >
          <img
            src={nexusHeroImg}
            alt="NEXORA Multi-Gaming Core"
            className="h-full w-full object-cover opacity-55"
          />
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_80%_at_78%_30%,rgba(124,58,237,0.34),transparent_65%),radial-gradient(ellipse_60%_70%_at_18%_85%,rgba(34,211,238,0.22),transparent_65%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#070910] via-[#070910]/88 to-[#070910]/45"
        />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_390px] gap-8 items-center px-6 py-10 sm:px-12 sm:py-14">
          <div className="max-w-2xl space-y-5">
            <div className="flex items-center gap-3">
              <NexusLogo size="lg" animated />
            </div>

            <h1 className="font-display text-4xl sm:text-5xl lg:text-[54px] font-extrabold tracking-tight text-white leading-[1.04]">
              One Universe.{' '}
              <span className="bg-gradient-to-r from-violet-300 via-indigo-300 to-cyan-300 bg-clip-text text-transparent">
                Infinite Competitive Worlds.
              </span>
            </h1>

            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
              NEXORA is a next-generation multi-gaming platform engineered for players who demand zero clutter, instant competition, persistent identity, and deep mastery across every arena we build.
            </p>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-cyan-400" />
                Unified NEXORA Identity
              </span>
              <span className="text-white/20">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Coins className="h-4 w-4 text-amber-400" />
                Shared Nepexo Wallet
              </span>
              <span className="text-white/20">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-4 w-4 text-violet-400" />
                Real-Time Friends &amp; Parties
              </span>
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <a
                href="#nexus-worlds"
                onClick={() => arcadeAudio.playClick()}
                className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-600 hover:from-violet-500 hover:via-indigo-500 hover:to-cyan-500 px-6 py-3.5 text-sm font-bold text-white shadow-[0_14px_34px_-10px_rgba(124,58,237,0.85)] whitespace-nowrap"
              >
                <Sparkles className="h-4 w-4" />
                <span>Explore Gaming Worlds</span>
                <ArrowRight className="h-4 w-4" />
              </a>

              {!hideDownloadCta && (
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playClick();
                    onOpenDownload();
                  }}
                  onMouseEnter={() => arcadeAudio.playHover()}
                  className="inline-flex items-center gap-2 rounded-xl border border-violet-300/40 bg-[#101320]/90 hover:border-cyan-400/60 hover:bg-[#171C30] px-5 py-3.5 text-sm font-bold text-white whitespace-nowrap"
                >
                  <Download className="h-4 w-4 text-violet-300" />
                  <span>Download NEXORA for Android</span>
                </button>
              )}

              {!user && (
                <button
                  type="button"
                  onClick={() => onOpenAuth('signup')}
                  onMouseEnter={() => arcadeAudio.playHover()}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-[#101320]/90 hover:border-cyan-400/50 hover:bg-[#171C30] px-5 py-3.5 text-sm font-bold text-white whitespace-nowrap"
                >
                  <UserPlus className="h-4 w-4 text-cyan-300" />
                  <span>Create NEXORA Account</span>
                </button>
              )}
            </div>
          </div>

          {/* Right Card: Sign In / Sign Up Portal or Active Player Passport */}
          <div className="rounded-2xl border border-white/15 bg-[#0C101C]/90 backdrop-blur-xl p-6 shadow-2xl space-y-5">
            {user ? (
              <>
                <div className="flex items-center gap-3.5 border-b border-white/10 pb-4">
                  <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-violet-600 to-cyan-500 flex items-center justify-center font-display text-xl font-extrabold text-white shadow-lg">
                    {user.username.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                      Signed In Explorer
                    </div>
                    <div className="font-display text-lg font-bold text-white truncate">
                      {user.username}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={onOpenWallet}
                    className="rounded-xl border border-amber-400/25 bg-amber-400/10 hover:bg-amber-400/15 p-3 text-left transition-colors"
                  >
                    <div className="text-[11px] font-medium text-amber-200/80">NEX Balance</div>
                    <div className="mt-1 font-mono text-lg font-extrabold text-amber-300 tabular-nums">
                      {user.credits.toLocaleString()}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenFriends}
                    className="rounded-xl border border-violet-400/25 bg-violet-500/10 hover:bg-violet-500/15 p-3 text-left transition-colors"
                  >
                    <div className="text-[11px] font-medium text-violet-200/80">Social Hub</div>
                    <div className="mt-1 font-display text-sm font-bold text-white">
                      Friends &amp; Invites
                    </div>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="w-full rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-bold text-slate-200 transition-colors"
                >
                  Manage Profile &amp; Recovery Settings
                </button>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-widest text-cyan-300">
                    NEXORA Passport
                  </div>
                  <h2 className="font-display text-xl font-bold text-white">
                    Join the Platform
                  </h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Jump into any arena as a guest, or sign in to save your progression, unlocks, saved setups, and match archive across sessions.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => onOpenAuth('signup')}
                    onMouseEnter={() => arcadeAudio.playHover()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-3 text-sm font-bold text-white shadow-[0_8px_22px_-6px_rgba(124,58,237,0.7)]"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Sign Up · Claim 351 NEX</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login')}
                    onMouseEnter={() => arcadeAudio.playHover()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#111627] hover:border-violet-400/45 hover:bg-white/10 px-4 py-3 text-sm font-bold text-white"
                  >
                    <LogIn className="h-4 w-4 text-violet-300" />
                    <span>Sign In to Existing Account</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Small Focused Gaming Entry Section: CHESS: LET'S BRAWL. */}
      <section id="nexus-worlds" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-widest text-violet-300">
              Featured World
            </div>
            <h2 className="mt-1 font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Enter Our First Dimension
            </h2>
          </div>
          <p className="text-xs text-slate-400 max-w-md">
            Our inaugural gaming universe is live. Step inside to transform your interface and begin your ascent.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            arcadeAudio.playGameLoad();
            onEnterChessWorld();
          }}
          onMouseEnter={() => arcadeAudio.playHover()}
          className="group relative w-full overflow-hidden rounded-3xl border border-violet-400/30 bg-[#0D101D] hover:border-cyan-400/60 text-left shadow-[0_24px_70px_-24px_rgba(124,58,237,0.5)] transition-all duration-300"
        >
          <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] items-stretch">
            <div className="relative min-h-[240px] sm:min-h-[300px] overflow-hidden">
              <img
                src={chessPortalImg}
                alt="CHESS: LET'S BRAWL."
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-r from-transparent via-transparent to-[#0D101D] hidden lg:block"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#0D101D] via-transparent to-transparent lg:hidden"
              />
            </div>

            <div className="relative z-10 flex flex-col justify-between p-7 sm:p-10 space-y-6">
              <div className="space-y-3">
                <div className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">
                  World 01 · Tactical Arena
                </div>
                <h3 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                  CHESS: LET&apos;S BRAWL.
                </h3>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Cross the portal into an atmospheric, futuristic dimension built for deep strategy, unlimited rewinds, custom experimental armies, real-time rivalries, and the 3500 Void King.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/10">
                <span className="text-xs font-medium text-slate-400">
                  Play instantly as guest or signed-in challenger
                </span>
                <span className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-500 group-hover:from-violet-500 group-hover:to-cyan-400 px-6 py-3 text-sm font-extrabold uppercase tracking-wider text-white shadow-[0_10px_28px_-6px_rgba(34,211,238,0.55)] whitespace-nowrap transition-all">
                  <span>LET&apos;S BRAWL</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </span>
              </div>
            </div>
          </div>
        </button>
      </section>
    </div>
  );
}
