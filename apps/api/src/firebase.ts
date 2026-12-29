import fs from 'node:fs';
import path from 'node:path';
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export interface FirebaseAppletConfig {
  projectId: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

let cachedConfig: FirebaseAppletConfig | null | undefined;
let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;

export function loadFirebaseAppletConfig(): FirebaseAppletConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;

  const envProjectId =
    process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '';
  const envDbId = process.env.FIRESTORE_DATABASE_ID || '';

  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '../../firebase-applet-config.json'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(candidate, 'utf8')
        ) as FirebaseAppletConfig;
        if (parsed.projectId) {
          cachedConfig = {
            ...parsed,
            projectId: envProjectId || parsed.projectId,
            firestoreDatabaseId: envDbId || parsed.firestoreDatabaseId || 'ekride-db',
          };
          return cachedConfig;
        }
      } catch {
        // ignore invalid config file
      }
    }
  }

  if (envProjectId) {
    cachedConfig = {
      projectId: envProjectId,
      firestoreDatabaseId: envDbId || 'ekride-db',
    };
    return cachedConfig;
  }

  cachedConfig = null;
  return null;
}

export function isFirebaseEnabled(): boolean {
  if (process.env.NODE_ENV === 'test' || process.env.DISABLE_FIREBASE === 'true') {
    return false;
  }
  return Boolean(loadFirebaseAppletConfig()?.projectId);
}

function getFirebaseAdminApp(): App | null {
  if (!isFirebaseEnabled()) return null;
  if (cachedApp) return cachedApp;

  const cfg = loadFirebaseAppletConfig();
  if (!cfg) return null;

  const existing = getApps();
  cachedApp =
    existing.length > 0
      ? existing[0]
      : initializeApp({
          projectId: cfg.projectId,
        });
  return cachedApp;
}

export function getFirestoreDb(): Firestore | null {
  if (cachedDb) return cachedDb;
  const app = getFirebaseAdminApp();
  const cfg = loadFirebaseAppletConfig();
  if (!app || !cfg) return null;

  cachedDb = getFirestore(app, cfg.firestoreDatabaseId || 'ekride-db');
  return cachedDb;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const app = getFirebaseAdminApp();
  if (!app) {
    throw new Error('Firebase Admin SDK is not configured');
  }
  return getAuth(app).verifyIdToken(idToken);
}

export async function syncDocumentToFirestore(
  collectionName: 'users' | 'bookings' | 'captains' | 'support_tickets',
  docId: string,
  payload: Record<string, unknown>
): Promise<void> {
  try {
    const db = getFirestoreDb();
    if (!db) return;
    await db.collection(collectionName).doc(docId).set(payload, { merge: true });
  } catch (err) {
    console.warn(
      `[firebase-sync] Failed to sync ${collectionName}/${docId}:`,
      err instanceof Error ? err.message : String(err)
    );
  }
}
