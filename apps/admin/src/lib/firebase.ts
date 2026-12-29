import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  type Auth,
  type ConfirmationResult,
} from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

export interface FirebaseRuntimeConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
}

let cachedConfig: FirebaseRuntimeConfig | null = null;
let cachedApp: FirebaseApp | null = null;

async function resolveFirebaseConfig(): Promise<FirebaseRuntimeConfig> {
  if (cachedConfig) return cachedConfig;

  const res = await fetch('/api/auth/firebase-config', { cache: 'no-store' });
  const json = (await res.json().catch(() => null)) as
    | { success: boolean; data?: FirebaseRuntimeConfig }
    | null;

  if (!res.ok || !json?.success || !json.data?.apiKey) {
    throw new Error('Firebase configuration could not be loaded from server');
  }

  cachedConfig = json.data;
  return cachedConfig;
}

export async function getFirebaseAppAsync(): Promise<FirebaseApp> {
  if (cachedApp) return cachedApp;
  const apps = getApps();
  if (apps.length > 0) {
    cachedApp = apps[0];
    return cachedApp;
  }
  const cfg = await resolveFirebaseConfig();
  cachedApp = initializeApp(cfg);
  return cachedApp;
}

export async function getFirebaseAuthClient(): Promise<Auth> {
  return getAuth(await getFirebaseAppAsync());
}

export async function getFirebaseFirestoreClient(): Promise<Firestore> {
  const cfg = await resolveFirebaseConfig();
  return getFirestore(await getFirebaseAppAsync(), cfg.firestoreDatabaseId || 'ekride-db');
}

export async function signInWithGooglePopup(): Promise<string> {
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
    const target = window.location.href.replace('://127.0.0.1', '://localhost');
    window.location.replace(target);
    throw new Error('Redirecting to localhost for Google Sign-In...');
  }
  const auth = await getFirebaseAuthClient();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user.getIdToken();
}

export async function sendFirebasePhoneOtp(
  containerId: string,
  phoneNumberE164: string
): Promise<ConfirmationResult> {
  const auth = await getFirebaseAuthClient();
  const win = window as unknown as { __ekrideRecaptcha?: RecaptchaVerifier };
  if (win.__ekrideRecaptcha) {
    try {
      win.__ekrideRecaptcha.clear();
    } catch {
      // ignore stale verifier
    }
  }
  const verifier = new RecaptchaVerifier(auth, containerId, {
    size: 'normal',
  });
  win.__ekrideRecaptcha = verifier;
  return signInWithPhoneNumber(auth, phoneNumberE164, verifier);
}

export async function confirmFirebasePhoneOtp(
  confirmation: ConfirmationResult,
  code: string
): Promise<string> {
  const cred = await confirmation.confirm(code);
  return cred.user.getIdToken();
}
