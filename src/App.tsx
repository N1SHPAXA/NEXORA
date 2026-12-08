import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  User,
  Hammer,
  ShoppingBag,
  Users,
  Search,
  Coins,
  LogOut,
  LogIn,
  Menu,
  X,
  Play,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';
import { apiRequest, setAuthToken } from './services/api';
import { signOutFirebase, syncBalanceSnapshotToFirestore } from './services/firebaseBridge';
import { DiscoveryView } from './components/DiscoveryView';
import { AvatarStudioView } from './components/AvatarStudioView';
import { CreationStudioView } from './components/CreationStudioView';
import { MarketplaceView } from './components/MarketplaceView';
import { SocialProfileView } from './components/SocialProfileView';
import { GamePlayerView } from './components/GamePlayerView';
import { AuthModal } from './components/AuthModal';
import { useToast } from './components/ToastContext';
import type {
  FriendRelation,
  GameRecord,
  MarketplaceItem,
  UserProfile,
} from './types';

type NavSection = 'discover' | 'avatar' | 'studio' | 'marketplace' | 'social';

export default function App() {
  const [section, setSection] = useState<NavSection>('discover');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [fbVerifiedUid, setFbVerifiedUid] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHighlight, setSearchHighlight] = useState(-1);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const { pushToast } = useToast();

  const [games, setGames] = useState<GameRecord[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [marketplaceItems, setMarketplaceItems] = useState<MarketplaceItem[]>([]);
  const [friends, setFriends] = useState<FriendRelation[]>([]);
  const [following, setFollowing] = useState<FriendRelation[]>([]);
  const [viewedProfileId, setViewedProfileId] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<{
    game: GameRecord;
    serverId?: string;
  } | null>(null);

  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return [...games].sort((a, b) => a.featured_rank - b.featured_rank).slice(0, 5);
    }
    return games
      .filter(
        (g) =>
          g.title.toLowerCase().includes(q) ||
          g.category.toLowerCase().includes(q) ||
          g.creator_name.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [games, searchQuery]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  async function refreshGames() {
    try {
      const res = await apiRequest<{ games: GameRecord[]; recentIds: string[] }>('/api/games');
      setGames(res.games);
      setRecentIds(res.recentIds);
    } catch {
      // ignore initial error
    }
  }

  async function refreshMarketplace() {
    try {
      const res = await apiRequest<{ items: MarketplaceItem[] }>('/api/marketplace');
      setMarketplaceItems(res.items);
    } catch {
      // ignore
    }
  }

  async function refreshSocial() {
    try {
      const res = await apiRequest<{
        friends: FriendRelation[];
        following: FriendRelation[];
      }>('/api/social/friends');
      setFriends(res.friends);
      setFollowing(res.following);
    } catch {
      setFriends([]);
      setFollowing([]);
    }
  }

  useEffect(() => {
    apiRequest<{ user: UserProfile | null }>('/api/auth/me')
      .then((res) => {
        if (res.user) setUser(res.user);
      })
      .catch(() => {});
    refreshGames();
    refreshMarketplace();
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFbVerifiedUid(fbUser && fbUser.emailVerified ? fbUser.uid : null);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (user) {
      refreshSocial();
      refreshMarketplace();
      refreshGames();
    } else {
      setFriends([]);
      setFollowing([]);
    }
  }, [user?.id]);

  // Live 1:1 NX balance stream from server (reflects external web/platform transfers instantly)
  useEffect(() => {
    if (!user?.id) return;
    const es = new EventSource('/api/bridge/v1/stream', { withCredentials: true });
    const handleBalance = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as { credits?: number; creatorEarnings?: number };
        if (typeof data.credits === 'number') {
          setUser((prev) =>
            prev
              ? {
                  ...prev,
                  credits: data.credits!,
                  creator_earnings:
                    typeof data.creatorEarnings === 'number'
                      ? data.creatorEarnings
                      : prev.creator_earnings,
                }
              : prev
          );
        }
      } catch {
        // ignore malformed event
      }
    };
    es.addEventListener('balance', handleBalance as EventListener);

    const onFocus = () => {
      apiRequest<{ user: UserProfile | null }>('/api/auth/me')
        .then((res) => {
          if (res.user) setUser(res.user);
        })
        .catch(() => {});
    };
    window.addEventListener('focus', onFocus);

    return () => {
      es.removeEventListener('balance', handleBalance as EventListener);
      es.close();
      window.removeEventListener('focus', onFocus);
    };
  }, [user?.id]);

  // Automatically keep Firestore wallet mirrored 1:1 whenever NEXUS NX balance changes
  useEffect(() => {
    if (!user || !fbVerifiedUid) return;
    const timer = window.setTimeout(() => {
      void syncBalanceSnapshotToFirestore(user).catch(() => {});
    }, 650);
    return () => window.clearTimeout(timer);
  }, [user?.id, user?.credits, user?.creator_earnings, fbVerifiedUid]);

  async function handleLogout() {
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    void signOutFirebase().catch(() => {});
    setAuthToken(null);
    setUser(null);
    pushToast('Signed out of NEXUS.', 'info');
  }

  const navItems: Array<{ id: NavSection; label: string; icon: typeof Compass }> = [
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'avatar', label: 'Avatar Lab', icon: User },
    { id: 'studio', label: 'Create Studio', icon: Hammer },
    { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag },
    { id: 'social', label: 'Friends & Safety', icon: Users },
  ];

  return (
    <div className="min-h-screen bg-[#090B10] text-[#F3F5F9] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-16 border-b border-white/10 bg-[#090B10]/95 px-4 lg:px-6 flex items-center justify-between gap-6">
        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label="Toggle navigation"
            className="lg:hidden rounded-lg p-2 text-slate-300 hover:bg-white/5"
          >
            {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setSection('discover');
              setViewedProfileId(null);
            }}
            className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            NEXUS
          </button>
        </div>

        {/* Search Input & Live Suggestions */}
        <div ref={searchBoxRef} className="hidden sm:flex flex-1 max-w-md relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
              setSearchHighlight(-1);
              if (section !== 'discover') setSection('discover');
            }}
            onKeyDown={(e) => {
              if (!searchOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                setSearchOpen(true);
                return;
              }
              if (e.key === 'Escape') {
                setSearchOpen(false);
                setSearchHighlight(-1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSearchHighlight((i) => Math.min(i + 1, searchSuggestions.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSearchHighlight((i) => Math.max(i - 1, -1));
              } else if (e.key === 'Enter' && searchHighlight >= 0 && searchSuggestions[searchHighlight]) {
                e.preventDefault();
                const picked = searchSuggestions[searchHighlight];
                setSearchQuery(picked.title);
                setSearchOpen(false);
                setSection('discover');
                setActiveSession({ game: picked });
              }
            }}
            placeholder="Search worlds, genres, or creators..."
            aria-label="Search NEXUS worlds"
            className="w-full rounded-lg border border-white/10 bg-[#11151E] pl-9 pr-8 py-2 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchHighlight(-1);
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1.5 rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}

          {searchOpen && (
            <div className="animate-panel-enter absolute left-0 right-0 top-full mt-1.5 rounded-xl border border-white/10 bg-[#11151E] shadow-2xl overflow-hidden z-40">
              <div className="px-3 py-2 border-b border-white/5 flex items-center justify-between text-[11px] text-slate-400">
                <span>{searchQuery.trim() ? 'Matching Worlds' : 'Top Recommended'}</span>
                <span className="font-mono">{searchSuggestions.length}</span>
              </div>
              {searchSuggestions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  No worlds match &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                <div className="divide-y divide-white/5 max-h-72 overflow-y-auto">
                  {searchSuggestions.map((g, idx) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setSearchQuery(g.title);
                        setSearchOpen(false);
                        setSection('discover');
                        setActiveSession({ game: g });
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left text-xs transition-colors ${
                        searchHighlight === idx
                          ? 'bg-cyan-500/15 text-white'
                          : 'hover:bg-white/5 text-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{g.title}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {g.category} · By {g.creator_name}
                        </p>
                      </div>
                      <span className="flex items-center gap-1 text-[11px] font-mono text-cyan-400 shrink-0">
                        <Play className="h-3 w-3 fill-current" />
                        {g.active_players}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Primary Action & Account */}
        <div className="flex items-center gap-4 shrink-0">
          {user ? (
            <>
              <button
                type="button"
                onClick={() => setSection('marketplace')}
                className="flex items-center gap-1.5 text-xs font-mono font-bold text-amber-400 hover:text-amber-300 tabular-nums whitespace-nowrap"
              >
                <Coins className="h-4 w-4" />
                <span>{user.credits.toLocaleString()} NX</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('social')}
                className="hidden md:block text-xs font-semibold text-slate-200 hover:text-white whitespace-nowrap"
              >
                {user.username}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign Out"
                aria-label="Sign Out"
                className="rounded-lg border border-white/10 bg-[#11151E] p-2 text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Platform Layout: Sidebar + Content */}
      <div className="flex flex-1 min-h-0">
        {/* Sidebar */}
        <aside
          className={`${
            sidebarOpen ? 'fixed inset-y-16 left-0 z-30 block' : 'hidden'
          } lg:static lg:block w-56 shrink-0 border-r border-white/10 bg-[#0C0F16] p-4`}
        >
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setSidebarOpen(false);
                    if (item.id !== 'social') setViewedProfileId(null);
                  }}
                  className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-cyan-500/15 text-cyan-300'
                      : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="mt-8 border-t border-white/10 pt-5 px-2 space-y-2 text-xs text-slate-400">
            <p className="font-semibold text-slate-300">Universe Stats</p>
            <div className="flex justify-between font-mono tabular-nums">
              <span>Worlds</span>
              <span className="text-white">{games.length}</span>
            </div>
            <div className="flex justify-between font-mono tabular-nums">
              <span>Live Players</span>
              <span className="text-cyan-400">
                {games.reduce((acc, g) => acc + g.active_players, 0)}
              </span>
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 p-4 md:p-6 lg:p-8 max-w-[1440px] mx-auto w-full">
          {section === 'discover' && (
            <DiscoveryView
              games={games}
              recentIds={recentIds}
              searchQuery={searchQuery}
              user={user}
              onPlayGame={(game, serverId) => setActiveSession({ game, serverId })}
              onOpenStudio={() => setSection('studio')}
              onRequireAuth={() => setAuthModalOpen(true)}
              onRefreshGames={refreshGames}
              onSelectCreator={(cid) => {
                setViewedProfileId(cid);
                setSection('social');
              }}
            />
          )}

          {section === 'avatar' && (
            <AvatarStudioView
              user={user}
              marketplaceItems={marketplaceItems}
              onRequireAuth={() => setAuthModalOpen(true)}
              onAvatarSaved={(cfg) => {
                if (user) setUser({ ...user, avatar_config: cfg });
              }}
              onNavigateMarketplace={() => setSection('marketplace')}
            />
          )}

          {section === 'studio' && (
            <CreationStudioView
              user={user}
              onRequireAuth={() => setAuthModalOpen(true)}
              onTestPlay={(draftGame) => setActiveSession({ game: draftGame })}
              onPublished={(published) => {
                refreshGames();
                setActiveSession({ game: published });
              }}
            />
          )}

          {section === 'marketplace' && (
            <MarketplaceView
              user={user}
              items={marketplaceItems}
              onRequireAuth={() => setAuthModalOpen(true)}
              onPurchased={(credits) => {
                if (user) setUser({ ...user, credits });
              }}
              onRefreshMarketplace={refreshMarketplace}
              onUserUpdated={setUser}
            />
          )}

          {section === 'social' && (
            <SocialProfileView
              user={user}
              friends={friends}
              following={following}
              games={games}
              viewedProfileId={viewedProfileId}
              onRequireAuth={() => setAuthModalOpen(true)}
              onRefreshSocial={refreshSocial}
              onUserUpdated={setUser}
              onJoinFriendGame={(game, serverId) => setActiveSession({ game, serverId })}
            />
          )}
        </main>
      </div>

      {/* Active 3D Multiplayer Game Session */}
      {activeSession && (
        <GamePlayerView
          game={activeSession.game}
          preferredServerId={activeSession.serverId}
          user={user}
          friends={friends}
          onExit={() => {
            setActiveSession(null);
            refreshGames();
          }}
          onCreditsUpdated={(credits) => {
            if (user) setUser({ ...user, credits });
          }}
        />
      )}

      {/* Auth Modal */}
      {authModalOpen && (
        <AuthModal
          onClose={() => setAuthModalOpen(false)}
          onSuccess={(u) => {
            setUser(u);
            setAuthModalOpen(false);
            pushToast(`Welcome back, ${u.username}!`, 'success');
          }}
        />
      )}
    </div>
  );
}
