import { signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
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
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type { UserProfile } from '../types';

function sanitizeId(raw: string, maxLen = 64): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, maxLen);
  return clean || 'nexus_id';
}

function sanitizeUsername(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_ ]/g, '').trim().slice(0, 32);
  return clean || 'NexusPlayer';
}

export async function signInWithFirebaseGoogle(): Promise<{
  uid: string;
  email: string;
  displayName: string;
  idToken: string;
}> {
  const cred = await signInWithPopup(auth, googleProvider);
  const idToken = await cred.user.getIdToken();
  return {
    uid: cred.user.uid,
    email: cred.user.email || '',
    displayName: cred.user.displayName || 'NexusExplorer',
    idToken,
  };
}

export async function signOutFirebase(): Promise<void> {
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

export async function syncWalletToFirestore(
  nexusUser: UserProfile,
  syncedPlatformsCount: number,
  eventType: 'wallet_sync' | 'voucher_mint' | 'voucher_claim' | 'platform_transfer' = 'wallet_sync',
  amountNx = nexusUser.credits,
  platformName = 'NEXUS Web'
): Promise<void> {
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
      platformName: platformName.slice(0, 64) || 'NEXUS',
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
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return false;

  const uid = sanitizeId(fbUser.uid, 128);
  const walletPath = `wallets/${uid}`;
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
    handleFirestoreError(error, OperationType.WRITE, walletPath);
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
