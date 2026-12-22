import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  doc,
  type Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from 'firebase/firestore';

export const JB_ESTATES_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBdsr3PxjuQRR88yD0lQ4-_ZrFjlq5vOqg',
  authDomain: 'jb-estates-manager.firebaseapp.com',
  projectId: 'jb-estates-manager',
  storageBucket: 'jb-estates-manager.firebasestorage.app',
  messagingSenderId: '369265901216',
  appId: '1:369265901216:web:561ef1bec2ebb87a3d13c5',
  firestoreDatabaseId: 'ai-studio-jbestatesmanager-4478847f-1467-461a-a3bb-ed7cd446f6eb',
};

const app = getApps().length > 0 ? getApp() : initializeApp(JB_ESTATES_FIREBASE_CONFIG);

function initFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        experimentalLongPollingOptions: { timeoutSeconds: 25 },
      },
      JB_ESTATES_FIREBASE_CONFIG.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, JB_ESTATES_FIREBASE_CONFIG.firestoreDatabaseId);
  }
}

export const db = initFirestore();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const STAFF_AUTH_DOMAIN = 'jbestates.app';

export const FIREBASE_META = {
  projectId: JB_ESTATES_FIREBASE_CONFIG.projectId,
  firestoreDatabaseId: JB_ESTATES_FIREBASE_CONFIG.firestoreDatabaseId,
};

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
  path: string | null,
): never {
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

export function normalizeUsername(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 60);
}

export function usernameToAuthEmail(nameOrEmail: string): string {
  const trimmed = nameOrEmail.trim().toLowerCase();
  if (trimmed.includes('@')) return trimmed;
  const slug = normalizeUsername(trimmed);
  return slug ? `${slug}@${STAFF_AUTH_DOMAIN}` : '';
}

export async function signInWithNameAndPassword(nameOrEmail: string, password: string) {
  const email = usernameToAuthEmail(nameOrEmail);
  if (!email) throw new Error('Please enter your assigned sign-in name.');
  return signInWithEmailAndPassword(auth, email, password);
}

/**
 * Creates a Firebase Auth account using a secondary Firebase App instance so
 * the currently logged-in Admin is never signed out when provisioning staff.
 */
export async function createAdminAssignedAuthAccount(usernameInput: string, password: string) {
  const username = normalizeUsername(usernameInput);
  if (!username) {
    throw new Error('Sign-in name must contain letters or numbers.');
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  const email = `${username}@${STAFF_AUTH_DOMAIN}`;

  const secondaryName = 'jbestates-staff-creator';
  const secondaryApp =
    getApps().find((a) => a.name === secondaryName) ||
    initializeApp(JB_ESTATES_FIREBASE_CONFIG, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    const uid = cred.user.uid;
    await signOut(secondaryAuth);
    return { uid, username, email };
  } catch (err) {
    await signOut(secondaryAuth).catch(() => undefined);
    throw err;
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}

async function testConnection(retry = true) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      if (retry) {
        setTimeout(() => {
          void testConnection(false);
        }, 2000);
        return;
      }
      if (typeof navigator === 'undefined' || navigator.onLine) {
        console.error('Please check your Firebase configuration.');
      }
    }
  }
}

void testConnection();
