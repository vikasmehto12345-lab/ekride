import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

export const FIREBASE_APPLET_CONFIG = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'AIzaSyChtzdg_4PNHISoWUxR58hv-PKSXdYby7s',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || 'ardent-mark-dlhpf.firebaseapp.com',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'ardent-mark-dlhpf',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || 'ardent-mark-dlhpf.firebasestorage.app',
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '328117386234',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '1:328117386234:web:741f71e6546e6437810243',
  firestoreDatabaseId: process.env.NEXT_PUBLIC_FIRESTORE_DATABASE_ID || 'ekride-db',
};

let cachedApp: FirebaseApp | null = null;

export function getFirebaseApp(): FirebaseApp {
  if (cachedApp) return cachedApp;
  const apps = getApps();
  cachedApp = apps.length > 0 ? apps[0] : initializeApp(FIREBASE_APPLET_CONFIG);
  return cachedApp;
}

export function getFirebaseAuthClient(): Auth {
  return getAuth(getFirebaseApp());
}

export function getFirebaseFirestoreClient(): Firestore {
  return getFirestore(getFirebaseApp(), FIREBASE_APPLET_CONFIG.firestoreDatabaseId);
}

export async function signInWithGooglePopup(): Promise<string> {
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
    const target = window.location.href.replace('://127.0.0.1', '://localhost');
    window.location.replace(target);
    throw new Error('Redirecting to localhost for Google Sign-In...');
  }
  const auth = getFirebaseAuthClient();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user.getIdToken();
}
