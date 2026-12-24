import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Copy, Check, KeyRound, Lock, Mail, X } from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { apiRequest, setAuthToken } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import {
  checkExistingFirestoreBranchWallet,
  FirebaseAuthUiError,
  signInWithFirebaseGoogle,
} from '../services/firebaseBridge';
import { auth, isFirebaseConfigured } from '../firebase';
import { NexusMark } from './NexusLogo';
import type { UserProfile } from '../types';

export interface AuthRewardInfo {
  firstLoginReward?: boolean;
  rewardGranted?: number;
}

interface Props {
  initialMode?: 'login' | 'signup';
  onClose: () => void;
  onSuccess: (user: UserProfile, rewardInfo?: AuthRewardInfo) => void;
}

export function AuthModal({ initialMode = 'login', onClose, onSuccess }: Props) {
  const [mode, setMode] = useState<'login' | 'signup' | 'recover'>(initialMode);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [unauthorizedHost, setUnauthorizedHost] = useState<string | null>(null);
  const [copiedHost, setCopiedHost] = useState(false);
  const authInFlightRef = useRef(false);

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
    if (authInFlightRef.current) return;
    setError('');
    setNotice('');
    setUnauthorizedHost(null);
    const trimmedEmail = email.trim();
    const trimmedUsername = username.trim();

    if (mode === 'recover') {
      if (!trimmedEmail || !recoveryCode.trim() || !password) {
        setError('Enter your account email, NEXORA recovery code, and new password.');
        return;
      }
      authInFlightRef.current = true;
      setLoading(true);
      try {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/recover', {
          method: 'POST',
          body: JSON.stringify({
            email: trimmedEmail,
            recoveryCode: recoveryCode.trim().toUpperCase(),
            newPassword: password,
          }),
        });
        setAuthToken(res.token);
        arcadeAudio.playClick();
        onSuccess(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Account recovery failed');
      } finally {
        authInFlightRef.current = false;
        setLoading(false);
      }
      return;
    }

    if (!trimmedEmail || !password) {
      setError('Please enter your credentials.');
      return;
    }
    authInFlightRef.current = true;
    setLoading(true);
    try {
      const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body =
        mode === 'signup'
          ? { email: trimmedEmail, username: trimmedUsername, password }
          : { email: trimmedEmail, password };

      const res = await apiRequest<{
        token: string;
        user: UserProfile;
        firstLoginReward?: boolean;
        rewardGranted?: number;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setAuthToken(res.token);
      arcadeAudio.playClick();
      onSuccess(res.user, {
        firstLoginReward: res.firstLoginReward,
        rewardGranted: res.rewardGranted,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      authInFlightRef.current = false;
      setLoading(false);
    }
  }

  async function handleFirebaseResetEmail() {
    setError('');
    setNotice('');
    const target = email.trim();
    if (!target || !target.includes('@')) {
      setError('Enter a valid email address first to send a Firebase reset link.');
      return;
    }
    if (!auth) {
      setError('Firebase email reset is unavailable in this environment.');
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, target);
      setNotice(`If a Firebase account exists for ${target}, a password reset email has been dispatched.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not dispatch reset email.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleAuth() {
    if (authInFlightRef.current) return;
    authInFlightRef.current = true;
    setError('');
    setNotice('');
    setUnauthorizedHost(null);
    setLoading(true);
    try {
      const result = await signInWithFirebaseGoogle({ allowRedirectFallback: true });
      if (result.redirectStarted || !result.idToken) {
        return;
      }
      const walletCheck = await checkExistingFirestoreBranchWallet();
      const res = await apiRequest<{
        token: string;
        user: UserProfile;
        firstLoginReward?: boolean;
        rewardGranted?: number;
      }>('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({
          idToken: result.idToken,
          hasExistingBranchWallet: walletCheck.exists,
        }),
      });
      setAuthToken(res.token);
      arcadeAudio.playClick();
      onSuccess(res.user, {
        firstLoginReward: res.firstLoginReward,
        rewardGranted: res.rewardGranted,
      });
    } catch (err) {
      if (err instanceof FirebaseAuthUiError && err.code === 'auth/unauthorized-domain' && err.hostname) {
        setUnauthorizedHost(err.hostname);
      }
      setError(err instanceof Error ? err.message : 'Google Firebase sign-in failed');
    } finally {
      authInFlightRef.current = false;
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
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
        className="animate-modal-enter w-full max-w-md rounded-2xl border border-violet-400/20 bg-[#101320] p-6 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <NexusMark size="md" animated />
            <div>
              <h2 className="font-display text-xl font-bold text-white">
                {mode === 'login'
                  ? 'Sign in to NEXORA'
                  : mode === 'signup'
                    ? 'Create NEXORA Account'
                    : 'Recover NEXORA Account'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                {mode === 'login'
                  ? 'Sign in across the Nepexo branch and track your shared NEX balance.'
                  : mode === 'signup'
                    ? 'First-time Nepexo branch logins receive 351 NEX once (0 extra on sibling platforms).'
                    : 'Reset your local password with a NEXORA recovery key or Google email link.'}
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

        <div className="mt-4 grid grid-cols-3 rounded-xl bg-[#070910] p-1 border border-white/5 gap-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
              setNotice('');
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition-all ${
              mode === 'login'
                ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError('');
              setNotice('');
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition-all ${
              mode === 'signup'
                ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign Up
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('recover');
              setError('');
              setNotice('');
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition-all ${
              mode === 'recover'
                ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Recover
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200 space-y-2">
              <p className="leading-relaxed">{error}</p>
              {unauthorizedHost && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-red-400/25 bg-[#070910] px-2.5 py-1.5">
                  <code className="font-mono text-[11px] text-amber-300 truncate">{unauthorizedHost}</code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(unauthorizedHost).then(() => {
                        setCopiedHost(true);
                        window.setTimeout(() => setCopiedHost(false), 1800);
                      }).catch(() => {});
                    }}
                    className="inline-flex items-center gap-1 shrink-0 rounded-md bg-white/10 hover:bg-white/15 px-2 py-1 text-[11px] font-semibold text-white"
                  >
                    {copiedHost ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedHost ? 'Copied' : 'Copy domain'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {notice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">
              {notice}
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
              className="w-full rounded-xl border border-white/10 bg-[#070910] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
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
                className="w-full rounded-xl border border-white/10 bg-[#070910] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              />
            </div>
          )}

          {mode === 'recover' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                NEXORA Recovery Code
              </label>
              <input
                type="text"
                required
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                placeholder="NX-XXXX-XXXX-XXXX"
                className="w-full rounded-xl border border-white/10 bg-[#070910] px-3 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              {mode === 'recover' ? 'New Password' : 'Password'}
            </label>
            <input
              type="password"
              required
              minLength={mode !== 'login' ? 8 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode !== 'login' ? 'Minimum 8 characters' : 'Enter your password'}
              className="w-full rounded-xl border border-white/10 bg-[#070910] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="nexus-cta-primary w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 hover:from-violet-500 hover:via-indigo-500 hover:to-blue-500 px-4 py-2.5 text-sm font-bold text-white shadow-[0_8px_22px_-6px_rgba(124,58,237,0.7)] disabled:opacity-60 transition-all"
          >
            {mode === 'recover' ? <KeyRound className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            <span>
              {loading
                ? 'Verifying...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'signup'
                    ? 'Create Account & Claim 351 NEX'
                    : 'Reset Password with Recovery Code'}
            </span>
          </button>

          {mode === 'recover' && isFirebaseConfigured && (
            <button
              type="button"
              disabled={loading}
              onClick={handleFirebaseResetEmail}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#070910] hover:bg-white/5 px-4 py-2 text-xs font-semibold text-slate-200"
            >
              <Mail className="h-3.5 w-3.5 text-cyan-400" />
              <span>Send Firebase Password Reset Email</span>
            </button>
          )}
        </form>

        {isFirebaseConfigured && mode !== 'recover' && (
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
              className="mt-2 w-full flex items-center justify-center gap-2.5 rounded-xl border border-white/15 bg-[#070910] px-4 py-2.5 text-sm font-semibold text-white hover:border-violet-400/40 hover:bg-white/5 disabled:opacity-60 transition-colors"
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
