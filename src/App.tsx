import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Home,
  Compass,
  Hammer,
  User,
  Users,
  MessageSquare,
  MoreHorizontal,
  Crown,
  Bell,
  Search,
  Coins,
  LogOut,
  LogIn,
  Menu,
  X,
  Play,
  ChevronDown,
  ShoppingBag,
  Cloud,
  Check,
  ArrowRight,
  Shield,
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
import { MessagesView } from './components/MessagesView';
import { GamePlayerView } from './components/GamePlayerView';
import { AuthModal } from './components/AuthModal';
import { useToast } from './components/ToastContext';
import type {
  DirectMessageRecord,
  FriendRelation,
  GameRecord,
  MarketplaceItem,
  UserProfile,
} from './types';

type NavSection =
  | 'home'
  | 'discover'
  | 'studio'
  | 'avatar'
  | 'social'
  | 'messages'
  | 'marketplace';

function NexusEmblem({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="nexusWingGrad" x1="4" y1="6" x2="44" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="48%" stopColor="#8B5CF6" />
          <stop offset="100%" stopColor="#C084FC" />
        </linearGradient>
      </defs>
      <path
        d="M8 10L24 24L40 10L34 24L40 38L24 24L8 38L14 24L8 10Z"
        fill="url(#nexusWingGrad)"
        fillOpacity="0.24"
        stroke="url(#nexusWingGrad)"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M15 9V39M33 9V39"
        stroke="#C4B5FD"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="24" cy="24" r="3" fill="#E0E7FF" />
    </svg>
  );
}

export default function App() {
  const [section, setSection] = useState<NavSection>('home');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [fbVerifiedUid, setFbVerifiedUid] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHighlight, setSearchHighlight] = useState(-1);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const { pushToast } = useToast();

  const [games, setGames] = useState<GameRecord[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [marketplaceItems, setMarketplaceItems] = useState<MarketplaceItem[]>([]);
  const [friends, setFriends] = useState<FriendRelation[]>([]);
  const [following, setFollowing] = useState<FriendRelation[]>([]);
  const [messages, setMessages] = useState<DirectMessageRecord[]>([]);
  const [unreadMessages, setUnreadMessages] = useState(0);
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

  // Global Ctrl+K / Cmd+K focus search shortcut and outside-click dismissal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchBoxRef.current && !searchBoxRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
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

  async function refreshMessages() {
    try {
      const res = await apiRequest<{
        messages: DirectMessageRecord[];
        unreadCount: number;
      }>('/api/messages');
      setMessages(res.messages);
      setUnreadMessages(res.unreadCount);
    } catch {
      setMessages([]);
      setUnreadMessages(0);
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
      refreshMessages();
    } else {
      setFriends([]);
      setFollowing([]);
      setMessages([]);
      setUnreadMessages(0);
    }
  }, [user?.id]);

  // Live 1:1 NX balance stream from server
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
    setProfileMenuOpen(false);
    pushToast('Signed out of NEXUS.', 'info');
  }

  async function respondFriendQuick(relationId: string, accept: boolean) {
    try {
      await apiRequest('/api/social/respond', {
        method: 'POST',
        body: JSON.stringify({ relationId, accept }),
      });
      refreshSocial();
      pushToast(accept ? 'Friend request accepted.' : 'Friend request declined.', 'info');
    } catch {
      // ignore
    }
  }

  const incomingRequests = friends.filter((f) => f.status === 'pending_incoming');
  const onlineFriends = friends.filter((f) => f.status === 'friend' && f.online);
  const friendsBadge = incomingRequests.length + onlineFriends.length;
  const totalNotifications = incomingRequests.length + unreadMessages;

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: typeof Home;
    badge?: number;
  }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'studio', label: 'Create', icon: Hammer },
    { id: 'avatar', label: 'Avatar', icon: User },
    { id: 'social', label: 'Friends', icon: Users, badge: friendsBadge > 0 ? friendsBadge : undefined },
    {
      id: 'messages',
      label: 'Messages',
      icon: MessageSquare,
      badge: unreadMessages > 0 ? unreadMessages : undefined,
    },
  ];

  return (
    <div className="min-h-screen text-[#F3F5F9] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-16 border-b border-white/[0.08] bg-[#080614]/95 px-4 lg:px-6 flex items-center justify-between gap-4">
        {/* Left: Hamburger + Brand Emblem */}
        <div className="flex items-center gap-3 shrink-0">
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
              setSection('home');
              setViewedProfileId(null);
            }}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 group"
          >
            <NexusEmblem className="h-8 w-8 transition-transform duration-200 group-hover:scale-105" />
            <span className="font-display text-xl font-extrabold tracking-wider bg-gradient-to-r from-white via-violet-100 to-violet-300 bg-clip-text text-transparent">
              NEXUS
            </span>
          </button>
        </div>

        {/* Center: Search Bar with Ctrl+K shortcut */}
        <div ref={searchBoxRef} className="hidden sm:flex flex-1 max-w-xl relative">
          <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-slate-400 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
              setSearchHighlight(-1);
              if (e.target.value.trim() && section !== 'discover' && section !== 'home') {
                setSection('discover');
              }
            }}
            onKeyDown={(e) => {
              if (!searchOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                setSearchOpen(true);
                return;
              }
              if (e.key === 'Escape') {
                setSearchOpen(false);
                setSearchHighlight(-1);
                searchInputRef.current?.blur();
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
                setActiveSession({ game: picked });
              }
            }}
            placeholder="Search games, creators, or worlds..."
            aria-label="Search NEXUS worlds"
            className="w-full rounded-full border border-violet-300/15 bg-[#120E24] pl-10 pr-20 py-2 text-xs text-white placeholder:text-slate-400 focus:border-violet-400/60 focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchHighlight(-1);
              }}
              aria-label="Clear search"
              className="absolute right-3 top-1.5 rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                searchInputRef.current?.focus();
                setSearchOpen(true);
              }}
              aria-label="Search shortcut Ctrl+K"
              className="absolute right-2 top-1.5 rounded-full border border-violet-400/20 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-mono text-violet-200 hover:bg-violet-500/25"
            >
              Ctrl + K
            </button>
          )}

          {searchOpen && (
            <div className="animate-panel-enter absolute left-0 right-0 top-full mt-2 rounded-2xl border border-violet-400/20 bg-[#120E24] shadow-2xl overflow-hidden z-40">
              <div className="px-4 py-2 border-b border-white/5 flex items-center justify-between text-[11px] text-slate-400">
                <span>{searchQuery.trim() ? 'Matching Worlds' : 'Top Recommended'}</span>
                <span className="font-mono">{searchSuggestions.length}</span>
              </div>
              {searchSuggestions.length === 0 ? (
                <div className="px-4 py-5 text-center text-xs text-slate-400">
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
                        setActiveSession({ game: g });
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors ${
                        searchHighlight === idx
                          ? 'bg-violet-500/20 text-white'
                          : 'hover:bg-white/5 text-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{g.title}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {g.category} · By {g.creator_name}
                        </p>
                      </div>
                      <span className="flex items-center gap-1 text-[11px] font-mono text-violet-300 shrink-0">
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

        {/* Right: Notifications, NX Credits, User Profile Dropdown */}
        <div className="flex items-center gap-3 shrink-0">
          {/* Notification Bell */}
          <div ref={notifRef} className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Notifications"
              className="relative rounded-full border border-white/10 bg-[#120E24] p-2 text-slate-200 hover:border-violet-400/40 hover:text-white"
            >
              <Bell className="h-4 w-4" />
              {totalNotifications > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-[10px] font-mono font-bold text-white flex items-center justify-center">
                  {totalNotifications > 9 ? '9+' : totalNotifications}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="animate-panel-enter absolute right-0 top-full mt-2 w-80 rounded-2xl border border-violet-400/20 bg-[#120E24] shadow-2xl overflow-hidden z-40">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                  <span className="font-display text-sm font-bold text-white">Notifications</span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {totalNotifications} unread
                  </span>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-white/5 text-xs">
                  {!user ? (
                    <div className="p-4 text-center text-slate-400 space-y-2">
                      <p>Sign in to see friend requests, room invites, and NX wallet updates.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          setAuthModalOpen(true);
                        }}
                        className="nexus-btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold"
                      >
                        Sign In
                      </button>
                    </div>
                  ) : totalNotifications === 0 ? (
                    <div className="p-5 text-center text-slate-400">
                      All caught up! No pending requests or unread messages.
                    </div>
                  ) : (
                    <>
                      {incomingRequests.map((req) => (
                        <div key={req.id} className="p-3.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-white truncate">
                              {req.username} sent a friend request
                            </p>
                            <p className="text-[11px] text-slate-400">Accept to connect &amp; join servers</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => respondFriendQuick(req.id, true)}
                              aria-label={`Accept ${req.username}`}
                              className="rounded-lg bg-emerald-500/20 p-1.5 text-emerald-300 hover:bg-emerald-500/30"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => respondFriendQuick(req.id, false)}
                              aria-label={`Decline ${req.username}`}
                              className="rounded-lg bg-rose-500/20 p-1.5 text-rose-300 hover:bg-rose-500/30"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                      {unreadMessages > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            setSection('messages');
                          }}
                          className="w-full p-3.5 text-left hover:bg-white/5 flex items-center justify-between"
                        >
                          <div>
                            <p className="font-semibold text-violet-200">
                              {unreadMessages} unread direct {unreadMessages === 1 ? 'message' : 'messages'}
                            </p>
                            <p className="text-[11px] text-slate-400">Open Messages inbox</p>
                          </div>
                          <ArrowRight className="h-3.5 w-3.5 text-violet-300" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {user ? (
            <>
              <button
                type="button"
                onClick={() => setSection('marketplace')}
                title="NX Wallet & Firebase Token Bridge"
                className="hidden sm:flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-[#161129] px-3 py-1.5 text-xs font-mono font-bold text-amber-300 hover:border-amber-400/50 tabular-nums whitespace-nowrap"
              >
                <Coins className="h-3.5 w-3.5" />
                <span>{user.credits.toLocaleString()} NX</span>
              </button>

              <div ref={profileRef} className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  aria-label="Account menu"
                  className="flex items-center gap-2 rounded-full border border-violet-400/25 bg-[#120E24] pl-1.5 pr-2.5 py-1 hover:border-violet-400/55"
                >
                  <div
                    className="h-7 w-7 rounded-full flex items-center justify-center font-display text-xs font-bold text-white border border-violet-300/40"
                    style={{ background: user.avatar_config?.torsoColor || '#6D28D9' }}
                  >
                    {user.username.slice(0, 2).toUpperCase()}
                  </div>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-300" />
                </button>

                {profileMenuOpen && (
                  <div className="animate-panel-enter absolute right-0 top-full mt-2 w-60 rounded-2xl border border-violet-400/20 bg-[#120E24] shadow-2xl overflow-hidden z-40 text-xs">
                    <div className="px-4 py-3 border-b border-white/10">
                      <p className="font-display font-bold text-white truncate">{user.username}</p>
                      <p className="text-[11px] font-mono text-amber-300 mt-0.5">
                        {user.credits.toLocaleString()} NX · {fbVerifiedUid ? 'Firebase Synced' : 'Local Wallet'}
                      </p>
                    </div>
                    <div className="p-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setSection('avatar');
                        }}
                        className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-slate-200 hover:bg-white/5"
                      >
                        <User className="h-3.5 w-3.5 text-violet-300" />
                        <span>Avatar Lab</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setSection('marketplace');
                        }}
                        className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-slate-200 hover:bg-white/5"
                      >
                        <ShoppingBag className="h-3.5 w-3.5 text-amber-300" />
                        <span>Marketplace &amp; NX Bridge</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setSection('social');
                        }}
                        className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-slate-200 hover:bg-white/5"
                      >
                        <Shield className="h-3.5 w-3.5 text-emerald-300" />
                        <span>Friends &amp; Safety</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-rose-300 hover:bg-rose-500/10"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="nexus-btn-primary flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold whitespace-nowrap shrink-0"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Platform Layout: Left Sidebar Rail + Main Content */}
      <div className="flex flex-1 min-h-0">
        {/* Sidebar */}
        <aside
          className={`${
            sidebarOpen ? 'fixed inset-y-16 left-0 z-30 flex' : 'hidden'
          } lg:static lg:flex flex-col justify-between w-52 shrink-0 border-r border-white/[0.07] bg-[#090717]/95 p-3.5`}
        >
          <div className="space-y-1">
            <nav className="space-y-1.5">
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
                      setMoreOpen(false);
                      if (item.id !== 'social') setViewedProfileId(null);
                    }}
                    className={`w-full flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all whitespace-nowrap ${
                      active
                        ? 'bg-gradient-to-r from-[#7C3AED] to-[#4F46E5] text-white shadow-lg shadow-violet-600/25'
                        : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono font-bold leading-none ${
                          active ? 'bg-white/20 text-white' : 'bg-rose-500 text-white'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* More Expandable Menu */}
              <div>
                <button
                  type="button"
                  onClick={() => setMoreOpen((v) => !v)}
                  className={`w-full flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all whitespace-nowrap ${
                    section === 'marketplace' || moreOpen
                      ? 'bg-white/[0.07] text-white'
                      : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <MoreHorizontal className="h-4 w-4 shrink-0" />
                    <span>More</span>
                  </span>
                </button>

                {moreOpen && (
                  <div className="animate-panel-enter mt-1 ml-2 space-y-1 border-l border-violet-400/20 pl-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setSection('marketplace');
                        setSidebarOpen(false);
                        setMoreOpen(false);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-300 hover:bg-white/5 hover:text-white"
                    >
                      <ShoppingBag className="h-3.5 w-3.5 text-violet-300" />
                      <span>Marketplace</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSection('marketplace');
                        setSidebarOpen(false);
                        setMoreOpen(false);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-300 hover:bg-white/5 hover:text-white"
                    >
                      <Cloud className="h-3.5 w-3.5 text-sky-300" />
                      <span>Firebase NX Bridge</span>
                    </button>
                  </div>
                )}
              </div>
            </nav>
          </div>

          {/* Bottom NEXUS+ Go Premium Card */}
          <div className="mt-6 pt-4 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={() => {
                setSection('marketplace');
                setSidebarOpen(false);
              }}
              className="w-full rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#1B1235] via-[#130D27] to-[#0E0A1D] p-3.5 text-left hover:border-amber-400/50 transition-all group"
            >
              <div className="flex items-center justify-between">
                <Crown className="h-5 w-5 text-amber-400" />
                <span className="text-[11px] font-mono text-amber-300">
                  {user ? `${user.credits} NX` : 'Passes'}
                </span>
              </div>
              <p className="mt-2 font-display text-sm font-extrabold tracking-wide text-white">
                NEXUS+
              </p>
              <p className="mt-0.5 text-xs font-medium text-violet-200 flex items-center gap-1 group-hover:text-amber-300">
                <span>Go Premium</span>
                <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
              </p>
            </button>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 p-4 md:p-6 lg:p-8 max-w-[1440px] mx-auto w-full">
          {(section === 'home' || section === 'discover') && (
            <DiscoveryView
              viewMode={section === 'home' ? 'home' : 'discover'}
              games={games}
              recentIds={recentIds}
              searchQuery={searchQuery}
              user={user}
              onPlayGame={(game, serverId) => setActiveSession({ game, serverId })}
              onOpenStudio={() => setSection('studio')}
              onOpenAllWorlds={() => setSection('discover')}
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

          {section === 'messages' && (
            <MessagesView
              user={user}
              friends={friends}
              messages={messages}
              games={games}
              onRequireAuth={() => setAuthModalOpen(true)}
              onRefreshMessages={refreshMessages}
              onJoinFriendGame={(game, serverId) => setActiveSession({ game, serverId })}
              onOpenFriends={() => setSection('social')}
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

