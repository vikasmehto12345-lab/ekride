import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const rawJson = process.env.FIREBASE_WEB_CONFIG?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      return NextResponse.json(
        { success: true, data: parsed },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    } catch {
      // fall through
    }
  }

  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', '..', 'firebase-applet-config.json'),
    '/app/firebase-applet-config.json',
  ];

  for (const candidate of candidatePaths) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as Record<string, unknown>;
        return NextResponse.json(
          { success: true, data: parsed },
          { headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
    } catch {
      // continue
    }
  }

  const fromEnv = {
    apiKey: process.env.FIREBASE_API_KEY || process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '',
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
    projectId: process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '',
    storageBucket:
      process.env.FIREBASE_STORAGE_BUCKET || process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
    messagingSenderId:
      process.env.FIREBASE_MESSAGING_SENDER_ID ||
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ||
      '',
    appId: process.env.FIREBASE_APP_ID || process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '',
    firestoreDatabaseId:
      process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
      process.env.NEXT_PUBLIC_FIRESTORE_DATABASE_ID ||
      'ekride-db',
  };

  if (!fromEnv.apiKey) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'FIREBASE_CONFIG_UNAVAILABLE',
          message: 'Firebase configuration is not loaded on server.',
        },
      },
      { status: 503 }
    );
  }

  return NextResponse.json(
    { success: true, data: fromEnv },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
