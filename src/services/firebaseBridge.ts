import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  authPersistenceReady,
  db,
  getFirebaseAuthDiagnostics,
  googleProvider,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType,
} from '../firebase';
import type { CustomGameBlueprint, GameCategory, GameRecord, UserProfile } from '../types';

function sanitizeId(raw: string, maxLen = 64): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, maxLen);
  return clean || 'nexus_id';
}

function sanitizeUsername(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_ ]/g, '').trim().slice(0, 32);
  return clean || 'NexusPlayer';
}

export interface FirebaseGoogleSignInResult {
  uid: string;
  email: string;
  displayName: string;
  idToken: string;
  redirectStarted?: boolean;
}

export class FirebaseAuthUiError extends Error {
  public readonly code: string;
  public readonly hostname: string;
  public readonly projectId: string;

  constructor(message: string, code: string, hostname = '', projectId = '') {
    super(message);
    this.name = 'FirebaseAuthUiError';
    this.code = code;
    this.hostname = hostname;
    this.projectId = projectId;
  }
}

function mapFirebaseAuthError(err: unknown): FirebaseAuthUiError {
  const diag = getFirebaseAuthDiagnostics();
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/unauthorized-domain' || rawMsg.includes('auth/unauthorized-domain')) {
    return new FirebaseAuthUiError(
      `Domain "${diag.hostname || 'this hostname'}" is not authorized in Firebase Authentication for project "${diag.projectId}". Add "${diag.hostname}" in Firebase Console → Authentication → Settings → Authorized domains.`,
      'auth/unauthorized-domain',
      diag.hostname,
      diag.projectId
    );
  }
  if (code === 'auth/popup-closed-by-user') {
    return new FirebaseAuthUiError(
      'Google sign-in popup was closed before completing authentication.',
      code,
      diag.hostname,
      diag.projectId
    );
  }
  if (code === 'auth/cancelled-popup-request') {
    return new FirebaseAuthUiError(
      'Another Google sign-in window is already open. Please complete or close it and try again.',
      code,
      diag.hostname,
      diag.projectId
    );
  }
  if (code === 'auth/popup-blocked') {
    return new FirebaseAuthUiError(
      diag.isInIframe
        ? 'Your browser blocked the Google sign-in popup inside the embedded frame. Please allow popups for this site or sign in with email & password.'
        : 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.',
      code,
      diag.hostname,
      diag.projectId
    );
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return new FirebaseAuthUiError(
      'An account already exists with the same email using a different sign-in method. Sign in with your email and password instead.',
      code,
      diag.hostname,
      diag.projectId
    );
  }
  if (code === 'auth/network-request-failed') {
    return new FirebaseAuthUiError(
      'Network error while contacting Google Authentication. Check your connection and try again.',
      code,
      diag.hostname,
      diag.projectId
    );
  }
  if (code === 'auth/operation-not-allowed') {
    return new FirebaseAuthUiError(
      `Google Sign-In is disabled in Firebase project "${diag.projectId}". Enable the Google provider in Firebase Console → Authentication → Sign-in method.`,
      code,
      diag.hostname,
      diag.projectId
    );
  }
  return new FirebaseAuthUiError(
    rawMsg || 'Google Firebase sign-in failed.',
    code || 'auth/unknown',
    diag.hostname,
    diag.projectId
  );
}

let inFlightGoogleAuth: Promise<FirebaseGoogleSignInResult> | null = null;

async function extractGoogleResult(cred: UserCredential): Promise<FirebaseGoogleSignInResult> {
  const idToken = await cred.user.getIdToken();
  return {
    uid: cred.user.uid,
    email: cred.user.email || '',
    displayName: cred.user.displayName || 'NexusExplorer',
    idToken,
  };
}

export async function signInWithFirebaseGoogle(options?: {
  allowRedirectFallback?: boolean;
}): Promise<FirebaseGoogleSignInResult> {
  if (!auth || !googleProvider) {
    throw new FirebaseAuthUiError(
      'Firebase authentication is not connected. Please sign in with email or username.',
      'auth/not-configured'
    );
  }
  if (inFlightGoogleAuth) {
    return inFlightGoogleAuth;
  }

  inFlightGoogleAuth = (async () => {
    await authPersistenceReady;
    const diag = getFirebaseAuthDiagnostics();
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return await extractGoogleResult(cred);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
      if (
        code === 'auth/popup-blocked' &&
        options?.allowRedirectFallback !== false &&
        !diag.isInIframe
      ) {
        await signInWithRedirect(auth, googleProvider);
        return {
          uid: '',
          email: '',
          displayName: '',
          idToken: '',
          redirectStarted: true,
        };
      }
      throw mapFirebaseAuthError(err);
    } finally {
      inFlightGoogleAuth = null;
    }
  })();

  return inFlightGoogleAuth;
}

export async function consumeFirebaseRedirectResult(): Promise<FirebaseGoogleSignInResult | null> {
  if (!auth || !isFirebaseConfigured) return null;
  await authPersistenceReady;
  try {
    const result = await getRedirectResult(auth);
    if (!result || !result.user) return null;
    return await extractGoogleResult(result);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export async function signOutFirebase(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

export interface FirestoreWalletSnapshot {
  balanceNx: number;
  creatorEarningsNx: number;
  syncedPlatformsCount: number;
  username: string;
  updatedAt?: unknown;
}

export interface FirestoreTokenEvent {
  id: string;
  eventType: string;
  amountNx: number;
  platformName: string;
  referenceId: string;
}

export async function checkExistingFirestoreBranchWallet(): Promise<{
  exists: boolean;
  balanceNx: number;
}> {
  if (!auth || !db) return { exists: false, balanceNx: 0 };
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return { exists: false, balanceNx: 0 };

  const uid = sanitizeId(fbUser.uid, 128);
  try {
    const snap = await getDoc(doc(db, 'wallets', uid));
    if (snap.exists()) {
      const data = snap.data() as Partial<FirestoreWalletSnapshot>;
      return {
        exists: true,
        balanceNx: Math.max(0, Math.round(Number(data.balanceNx ?? 0))),
      };
    }
  } catch {
    // Non-blocking: fall back to server claim ledger if Firestore rules restrict read
  }
  return { exists: false, balanceNx: 0 };
}

export async function syncWalletToFirestore(
  nexusUser: UserProfile,
  syncedPlatformsCount: number,
  eventType: 'wallet_sync' | 'voucher_mint' | 'voucher_claim' | 'platform_transfer' = 'wallet_sync',
  amountNx = nexusUser.credits,
  platformName = 'NEXORA Web'
): Promise<void> {
  if (!auth || !db) return;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = sanitizeId(fbUser.uid, 128);
  const walletPath = `wallets/${uid}`;
  const walletRef = doc(db, 'wallets', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'profile');
  const eventId = sanitizeId(`ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, 64);
  const eventRef = doc(db, 'wallets', uid, 'token_events', eventId);

  try {
    const existingWallet = await getDoc(walletRef);
    const existingPrivate = await getDoc(privateRef);
    const batch = writeBatch(db);

    const safeBalance = Math.max(0, Math.min(1_000_000_000, Math.round(nexusUser.credits)));
    const safeEarnings = Math.max(0, Math.min(1_000_000_000, Math.round(nexusUser.creator_earnings)));
    const safePlatforms = Math.max(0, Math.min(1000, Math.round(syncedPlatformsCount)));
    const safeUsername = sanitizeUsername(nexusUser.username);
    const safeNexusId = sanitizeId(nexusUser.id, 64);

    if (!existingWallet.exists()) {
      batch.set(walletRef, {
        ownerUid: uid,
        nexusUserId: safeNexusId,
        username: safeUsername,
        balanceNx: safeBalance,
        creatorEarningsNx: safeEarnings,
        tokenSymbol: 'NX',
        syncedPlatformsCount: safePlatforms,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(walletRef, {
        username: safeUsername,
        balanceNx: safeBalance,
        creatorEarningsNx: safeEarnings,
        syncedPlatformsCount: safePlatforms,
        updatedAt: serverTimestamp(),
      });
    }

    if (!existingPrivate.exists() && fbUser.email) {
      batch.set(privateRef, {
        ownerUid: uid,
        email: fbUser.email.slice(0, 160),
        nexusUserId: safeNexusId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(eventRef, {
      ownerUid: uid,
      walletId: uid,
      eventType,
      amountNx: Math.max(-10_000_000, Math.min(10_000_000, Math.round(amountNx))),
      platformName: platformName.slice(0, 64) || 'NEXORA',
      referenceId: eventId,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, walletPath);
  }
}

export async function syncBalanceSnapshotToFirestore(
  nexusUser: UserProfile,
  syncedPlatformsCount = 0
): Promise<boolean> {
  if (!auth || !db) return false;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return false;

  const uid = sanitizeId(fbUser.uid, 128);
  const walletRef = doc(db, 'wallets', uid);

  const safeBalance = Math.max(0, Math.min(1_000_000_000, Math.round(nexusUser.credits)));
  const safeEarnings = Math.max(0, Math.min(1_000_000_000, Math.round(nexusUser.creator_earnings)));
  const safePlatforms = Math.max(0, Math.min(1000, Math.round(syncedPlatformsCount)));
  const safeUsername = sanitizeUsername(nexusUser.username);
  const safeNexusId = sanitizeId(nexusUser.id, 64);

  try {
    const existingWallet = await getDoc(walletRef);
    if (!existingWallet.exists()) {
      await setDoc(walletRef, {
        ownerUid: uid,
        nexusUserId: safeNexusId,
        username: safeUsername,
        balanceNx: safeBalance,
        creatorEarningsNx: safeEarnings,
        tokenSymbol: 'NX',
        syncedPlatformsCount: safePlatforms,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    }

    const current = existingWallet.data() as Partial<FirestoreWalletSnapshot>;
    if (
      current.balanceNx === safeBalance &&
      current.creatorEarningsNx === safeEarnings &&
      current.username === safeUsername
    ) {
      return false; // Skip no-op Firestore write
    }

    await updateDoc(walletRef, {
      username: safeUsername,
      balanceNx: safeBalance,
      creatorEarningsNx: safeEarnings,
      syncedPlatformsCount: Math.max(safePlatforms, Number(current.syncedPlatformsCount ?? 0)),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.warn('Firestore balance snapshot skipped:', error instanceof Error ? error.message : error);
    return false;
  }
}

export async function mirrorPlatformToFirestore(params: {
  platformId: string;
  nexusUserId: string;
  platformName: string;
  platformType: 'web' | 'game_engine' | 'mobile' | 'bot';
  allowedOrigin: string;
  status: 'active' | 'revoked';
  totalTransferredNx?: number;
  isNew?: boolean;
}): Promise<void> {
  if (!auth || !db) return;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = sanitizeId(fbUser.uid, 128);
  const pid = sanitizeId(params.platformId, 128);
  const path = `external_platforms/${pid}`;

  try {
    if (params.isNew) {
      await setDoc(doc(db, 'external_platforms', pid), {
        ownerUid: uid,
        nexusUserId: sanitizeId(params.nexusUserId, 64),
        platformName: params.platformName.trim().slice(0, 64) || 'External Web App',
        platformType: params.platformType,
        allowedOrigin: params.allowedOrigin.trim().slice(0, 200) || '*',
        status: params.status,
        totalTransferredNx: Math.max(0, Math.round(params.totalTransferredNx ?? 0)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'external_platforms', pid), {
        status: params.status,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, params.isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function mirrorVoucherToFirestore(params: {
  bridgeId: string;
  nexusUserId: string;
  voucherCode: string;
  amountNx: number;
  targetPlatform: string;
  status: 'active' | 'redeemed' | 'cancelled';
  redeemedByUid?: string;
}): Promise<void> {
  if (!auth || !db) return;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = sanitizeId(fbUser.uid, 128);
  const bid = sanitizeId(params.bridgeId, 128);
  const path = `token_bridges/${bid}`;

  try {
    if (params.status === 'active') {
      await setDoc(doc(db, 'token_bridges', bid), {
        ownerUid: uid,
        nexusUserId: sanitizeId(params.nexusUserId, 64),
        voucherCode: params.voucherCode.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 48),
        amountNx: Math.max(1, Math.min(1_000_000, Math.round(params.amountNx))),
        targetPlatform: params.targetPlatform.trim().slice(0, 64) || 'External Web',
        status: 'active',
        redeemedByUid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'token_bridges', bid), {
        status: params.status,
        redeemedByUid: (params.redeemedByUid || uid).slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadFirestoreWalletOverview(): Promise<{
  wallet: FirestoreWalletSnapshot | null;
  events: FirestoreTokenEvent[];
}> {
  if (!auth || !db) {
    return { wallet: null, events: [] };
  }
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) {
    return { wallet: null, events: [] };
  }
  const uid = sanitizeId(fbUser.uid, 128);

  let wallet: FirestoreWalletSnapshot | null = null;
  try {
    const snap = await getDoc(doc(db, 'wallets', uid));
    if (snap.exists()) {
      wallet = snap.data() as FirestoreWalletSnapshot;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `wallets/${uid}`);
  }

  let events: FirestoreTokenEvent[] = [];
  if (wallet) {
    try {
      const q = query(
        collection(db, 'wallets', uid, 'token_events'),
        where('ownerUid', '==', uid),
        where('walletId', '==', uid),
        limit(12)
      );
      const listSnap = await getDocs(q);
      events = listSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<FirestoreTokenEvent, 'id'>),
      }));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `wallets/${uid}/token_events`);
    }
  }

  return { wallet, events };
}

function sanitizePublishedBlueprint(bp: CustomGameBlueprint | null): CustomGameBlueprint {
  const validTemplates = ['dodge_arena', 'brick_breaker', 'sky_runner', 'space_wave'] as const;
  const validBg = ['midnight', 'slate', 'forest', 'sunset', 'ocean'] as const;
  const validRules = ['standard', 'turbo', 'shield_start', 'double_points'] as const;
  const safeHex = (val: unknown, fallback: string) =>
    typeof val === 'string' && /^#[0-9A-Fa-f]{6}$/.test(val) ? val : fallback;
  const clamp = (n: unknown, min: number, max: number, fb: number) => {
    const num = Number(n);
    return Number.isFinite(num) ? Math.max(min, Math.min(max, Math.round(num))) : fb;
  };
  const src = bp ?? {
    template: 'dodge_arena',
    themeColor: '#22d3ee',
    accentColor: '#f59e0b',
    bgStyle: 'midnight',
    playerSpeed: 6,
    difficulty: 'medium',
    enemyCount: 4,
    enemySpeed: 5,
    targetScore: 300,
    lives: 3,
    obstacles: [],
    specialRule: 'standard',
  };
  return {
    template: validTemplates.includes(src.template) ? src.template : 'dodge_arena',
    themeColor: safeHex(src.themeColor, '#22d3ee'),
    accentColor: safeHex(src.accentColor, '#f59e0b'),
    bgStyle: validBg.includes(src.bgStyle) ? src.bgStyle : 'midnight',
    playerSpeed: clamp(src.playerSpeed, 1, 10, 6),
    difficulty: ['easy', 'medium', 'hard'].includes(src.difficulty) ? src.difficulty : 'medium',
    enemyCount: clamp(src.enemyCount, 1, 12, 4),
    enemySpeed: clamp(src.enemySpeed, 1, 10, 5),
    targetScore: clamp(src.targetScore, 50, 2000, 300),
    lives: clamp(src.lives, 1, 5, 3),
    obstacles: Array.isArray(src.obstacles)
      ? src.obstacles.slice(0, 24).map((o) => ({
          x: clamp(o?.x, 4, 88, 20),
          y: clamp(o?.y, 4, 88, 20),
          w: clamp(o?.w, 4, 28, 10),
          h: clamp(o?.h, 4, 28, 10),
        }))
      : [],
    specialRule: validRules.includes(src.specialRule) ? src.specialRule : 'standard',
  };
}

export async function publishGameToFirestore(game: GameRecord): Promise<boolean> {
  if (!isFirebaseConfigured || !auth || !db) return false;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return false;
  if (!game.is_published || game.is_official) return false;

  const uid = sanitizeId(fbUser.uid, 128);
  const gameId = sanitizeId(game.id, 64);
  const slug = (game.slug || gameId).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80);
  const ref = doc(db, 'published_games', gameId);
  const validCategories: GameCategory[] = [
    'Arcade',
    'Puzzle',
    'Racing & Driving',
    'Sports',
    'Action',
    'Strategy',
  ];
  const safeCat: GameCategory = validCategories.includes(game.category) ? game.category : 'Arcade';
  const safeBp = sanitizePublishedBlueprint(game.blueprint);

  try {
    const existing = await getDoc(ref);
    const payloadBase = {
      creatorName: (game.creator_name || 'Creator').trim().slice(0, 32) || 'Creator',
      title: game.title.trim().slice(0, 60) || 'Arcade Game',
      description: (game.description || '').trim().slice(0, 400),
      instructions: (game.instructions || '').trim().slice(0, 320),
      controlsHint: (game.controls_hint || 'WASD / Arrows or Touch').trim().slice(0, 160),
      category: safeCat,
      thumbnailUrl: (game.thumbnail_url || `custom:${safeBp.bgStyle}:${safeBp.template}`).slice(0, 160),
      blueprint: safeBp,
      isPublished: true,
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerUid: uid,
        nexusUserId: sanitizeId(game.creator_id, 64),
        gameId,
        slug: slug.length >= 4 ? slug : `user-${gameId}`,
        ...payloadBase,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payloadBase);
    }
    return true;
  } catch (error) {
    console.warn('Firestore published_games sync skipped:', error instanceof Error ? error.message : error);
    return false;
  }
}

export async function deletePublishedGameFromFirestore(gameId: string): Promise<void> {
  if (!isFirebaseConfigured || !auth || !db) return;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const safeId = sanitizeId(gameId, 64);
  try {
    await deleteDoc(doc(db, 'published_games', safeId));
  } catch (error) {
    console.warn('Firestore published_games delete skipped:', error instanceof Error ? error.message : error);
  }
}

export async function loadPublishedGamesFromFirestore(): Promise<GameRecord[]> {
  if (!isFirebaseConfigured || !db) return [];
  try {
    const q = query(
      collection(db, 'published_games'),
      where('isPublished', '==', true),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const toIso = (val: unknown) => {
        if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
          return (val as { toDate: () => Date }).toDate().toISOString();
        }
        return typeof val === 'string' ? val : new Date().toISOString();
      };
      const blueprint = sanitizePublishedBlueprint((data.blueprint as CustomGameBlueprint) || null);
      return {
        id: String(data.gameId || d.id),
        slug: String(data.slug || d.id),
        creator_id: String(data.nexusUserId || data.ownerUid || 'usr_community'),
        creator_name: String(data.creatorName || 'Creator'),
        title: String(data.title || 'Community Game'),
        description: String(data.description || ''),
        instructions: String(data.instructions || ''),
        controls_hint: String(data.controlsHint || ''),
        category: (data.category as GameCategory) || 'Arcade',
        thumbnail_url: String(data.thumbnailUrl || `custom:${blueprint.bgStyle}:${blueprint.template}`),
        blueprint,
        is_official: false,
        is_featured: false,
        featured_rank: 90,
        is_published: true,
        plays_count: 0,
        likes_count: 0,
        favorited: false,
        created_at: toIso(data.createdAt),
        updated_at: toIso(data.updatedAt),
      } satisfies GameRecord;
    });
  } catch {
    return [];
  }
}
