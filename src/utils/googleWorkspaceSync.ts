import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
] as const;

export interface ConnectedGoogleAccount {
  email: string;
  displayName: string;
  connected: boolean;
}

let cachedAccessToken: string | null = null;
let connectedUser: User | null = null;
let isSigningIn = false;
let authListenerInitialized = false;
const listeners = new Set<(account: ConnectedGoogleAccount | null) => void>();

function getFirebaseAuthInstance(): Auth {
  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  const auth = getAuth(app);
  if (!authListenerInitialized) {
    authListenerInitialized = true;
    onAuthStateChanged(auth, (user) => {
      if (user) {
        connectedUser = user;
        if (!cachedAccessToken && !isSigningIn) {
          cachedAccessToken = null;
        }
      } else {
        connectedUser = null;
        cachedAccessToken = null;
      }
      notifyListeners();
    });
  }
  return auth;
}

function notifyListeners() {
  const snapshot = getConnectedGoogleAccount();
  listeners.forEach((cb) => cb(snapshot));
}

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export function getConnectedGoogleAccount(): ConnectedGoogleAccount | null {
  if (!cachedAccessToken || !connectedUser) return null;
  return {
    email: connectedUser.email || '',
    displayName: connectedUser.displayName || connectedUser.email || 'Google Account',
    connected: true,
  };
}

export function subscribeGoogleSyncAccount(
  cb: (account: ConnectedGoogleAccount | null) => void,
): () => void {
  if (typeof window !== 'undefined') {
    getFirebaseAuthInstance();
  }
  listeners.add(cb);
  cb(getConnectedGoogleAccount());
  return () => {
    listeners.delete(cb);
  };
}

export async function connectGoogleWorkspaceForSync(): Promise<{
  accessToken: string;
  account: ConnectedGoogleAccount;
}> {
  const auth = getFirebaseAuthInstance();
  const provider = new GoogleAuthProvider();
  WORKSPACE_SCOPES.forEach((scope) => provider.addScope(scope));
  provider.setCustomParameters({ prompt: 'select_account' });

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in completed, but no Workspace access token was returned.');
    }
    cachedAccessToken = credential.accessToken;
    connectedUser = result.user;
    const account: ConnectedGoogleAccount = {
      email: result.user.email || '',
      displayName: result.user.displayName || result.user.email || 'Google Account',
      connected: true,
    };
    notifyListeners();
    return { accessToken: cachedAccessToken, account };
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGoogleWorkspace(): Promise<void> {
  const auth = getFirebaseAuthInstance();
  cachedAccessToken = null;
  connectedUser = null;
  await signOut(auth);
  notifyListeners();
}
