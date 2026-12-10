import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const isPlaceholder =
  !firebaseConfig.projectId ||
  firebaseConfig.projectId === 'remixed-project-id' ||
  !firebaseConfig.apiKey ||
  firebaseConfig.firestoreDatabaseId === 'remixed-firestore-database-id';

const app: FirebaseApp | null = isPlaceholder
  ? null
  : getApps().length
    ? getApp()
    : initializeApp(firebaseConfig);

const hasNamedDb =
  Boolean(firebaseConfig.firestoreDatabaseId) &&
  firebaseConfig.firestoreDatabaseId !== '(default)' &&
  firebaseConfig.firestoreDatabaseId !== 'remixed-firestore-database-id';

export const db: Firestore | null = app
  ? hasNamedDb
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : getFirestore(app)
  : null;
export const auth: Auth | null = app ? getAuth(app) : null;
export const googleProvider: GoogleAuthProvider | null = app ? new GoogleAuthProvider() : null;

if (googleProvider) {
  googleProvider.addScope('email');
  googleProvider.addScope('profile');
  googleProvider.setCustomParameters({
    prompt: 'select_account',
  });
}

export const authPersistenceReady: Promise<void> =
  auth && typeof window !== 'undefined'
    ? setPersistence(auth, browserLocalPersistence).catch(() =>
        setPersistence(auth, browserSessionPersistence).catch(() =>
          setPersistence(auth, inMemoryPersistence).catch(() => {})
        )
      )
    : Promise.resolve();

export function getFirebaseAuthDiagnostics() {
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  let isInIframe = false;
  try {
    isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    isInIframe = true;
  }
  return {
    configured: !isPlaceholder,
    projectId: firebaseConfig.projectId || '',
    authDomain: firebaseConfig.authDomain || '',
    hostname,
    origin,
    isInIframe,
  };
}

export const isFirebaseConfigured = !isPlaceholder;
export { firebaseConfig };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  if (isPlaceholder || !db) return false;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission-denied on the unexposed test doc still confirms live server reachability
    return true;
  }
}

if (typeof window !== 'undefined' && !isPlaceholder) {
  void testConnection();
}
