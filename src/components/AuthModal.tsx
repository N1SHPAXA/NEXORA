import { useEffect, useState, type FormEvent } from 'react';
import { X, Lock } from 'lucide-react';
import { apiRequest, setAuthToken } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import { signInWithFirebaseGoogle } from '../services/firebaseBridge';
import { isFirebaseConfigured } from '../firebase';
import type { UserProfile } from '../types';

interface Props {
  initialMode?: 'login' | 'signup';
  onClose: () => void;
  onSuccess: (user: UserProfile) => void;
}

export function AuthModal({ initialMode = 'login', onClose, onSuccess }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    arcadeAudio.playMenuOpen();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        arcadeAudio.playMenuClose();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body = mode === 'signup' ? { email, username, password } : { email, password };

      const res = await apiRequest<{ token: string; user: UserProfile }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setAuthToken(res.token);
      arcadeAudio.playClick();
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleAuth() {
    setError('');
    setLoading(true);
    try {
      const { idToken } = await signInWithFirebaseGoogle();
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setAuthToken(res.token);
      arcadeAudio.playClick();
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Firebase sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          arcadeAudio.playMenuClose();
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="animate-modal-enter w-full max-w-md rounded-2xl border border-white/10 bg-[#121827] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/NEXUS_466b088c.jpeg"
              alt="NEXUS"
              referrerPolicy="no-referrer"
              className="h-10 w-10 rounded-xl object-cover border border-white/15 shrink-0"
            />
            <div>
              <h2 className="font-display text-xl font-bold text-white">
                {mode === 'login' ? 'Sign in to NEXUS' : 'Create NEXUS Account'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                {mode === 'login'
                  ? 'Add friends, play multiplayer, and track your NEX balance.'
                  : 'New accounts receive 500 starter NEX to publish custom games.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              arcadeAudio.playMenuClose();
              onClose();
            }}
            aria-label="Close modal"
            className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex rounded-xl bg-slate-950 p-1 border border-white/5">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === 'login' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError('');
            }}
            className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === 'signup' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              {mode === 'login' ? 'Email or Username' : 'Email Address'}
            </label>
            <input
              type={mode === 'login' ? 'text' : 'email'}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={mode === 'login' ? 'player@example.com or username' : 'player@example.com'}
              className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Username</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={20}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ArcadeAce_01"
                className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors"
          >
            <Lock className="h-4 w-4" />
            <span>
              {loading
                ? 'Verifying...'
                : mode === 'login'
                  ? 'Sign In'
                  : 'Create Account & Claim 500 NEX'}
            </span>
          </button>
        </form>

        {isFirebaseConfigured && (
          <div className="mt-4">
            <div className="relative flex items-center py-2">
              <div className="flex-grow border-t border-white/10" />
              <span className="mx-3 shrink text-[11px] uppercase tracking-wider text-slate-500">
                Or continue with Google
              </span>
              <div className="flex-grow border-t border-white/10" />
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleAuth}
              className="mt-2 w-full flex items-center justify-center gap-2.5 rounded-xl border border-white/15 bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/5 disabled:opacity-60 transition-colors"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
