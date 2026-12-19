import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const firebaseProjectId = firebaseConfig.projectId;
export const firestoreDatabaseId = firebaseConfig.firestoreDatabaseId;

const QUOTA_BLOCK_KEY = 'fb_quota_blocked_until_v1';
let firestoreQuotaBlockedUntil = 0;

function getQuotaBlockedUntil(): number {
  let until = firestoreQuotaBlockedUntil;
  if (typeof window !== 'undefined') {
    try {
      const stored = Number(window.localStorage.getItem(QUOTA_BLOCK_KEY) || '0');
      if (Number.isFinite(stored) && stored > until) {
        until = stored;
        firestoreQuotaBlockedUntil = stored;
      }
    } catch {
      // ignore storage errors
    }
  }
  return until;
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded')
  );
}

export function markFirestoreQuotaExceeded(cooldownMs = 600_000): void {
  const until = Date.now() + cooldownMs;
  firestoreQuotaBlockedUntil = until;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(QUOTA_BLOCK_KEY, String(until));
    } catch {
      // ignore storage errors
    }
  }
}

export function resetFirestoreQuotaCircuit(): void {
  firestoreQuotaBlockedUntil = 0;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(QUOTA_BLOCK_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

export function isFirestoreQuotaCircuitOpen(): boolean {
  return Date.now() < getQuotaBlockedUntil();
}

function createFirestoreInstance(): Firestore {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          ignoreUndefinedProperties: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let authFlowInProgress = false;
export function setAuthFlowInProgress(active: boolean): void {
  authFlowInProgress = active;
}
export function isAuthFlowInProgress(): boolean {
  return authFlowInProgress;
}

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
  if (isFirestoreQuotaError(error)) {
    markFirestoreQuotaExceeded();
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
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

async function testConnection(retryAttempt = 0): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  if (retryAttempt === 0 && typeof window !== 'undefined') {
    try {
      if (window.sessionStorage.getItem('fb_conn_checked_v1') === '1') {
        return;
      }
      window.sessionStorage.setItem('fb_conn_checked_v1', '1');
    } catch {
      // ignore storage errors
    }
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded();
      return;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      if (retryAttempt < 1) {
        await enableNetwork(db).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return testConnection(retryAttempt + 1);
      }
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void enableNetwork(db).catch(() => {});
  });
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    window.addEventListener(
      'online',
      () => {
        void testConnection();
      },
      { once: true }
    );
  } else {
    void testConnection();
  }
} else {
  void testConnection();
}
