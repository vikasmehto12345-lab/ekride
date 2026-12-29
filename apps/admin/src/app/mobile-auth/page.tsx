'use client';

import { useEffect, useState } from 'react';
import { signInWithGooglePopup } from '@/lib/firebase';

const ALLOWED_SCHEMES = ['ekride://', 'ekride-captain://'];

export default function MobileAuthPage() {
  const [redirect, setRedirect] = useState('ekride://auth');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const r = params.get('redirect');
      if (r) setRedirect(r);
    }
  }, []);

  const roleLabel = redirect.startsWith('ekride-captain://') ? 'Ekride Captain' : 'Ekride Customer';
  const isAllowedRedirect = ALLOWED_SCHEMES.some((prefix) => redirect.startsWith(prefix));

  async function handleGoogleSignIn() {
    if (!isAllowedRedirect) {
      setError('Invalid mobile redirect URI.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const idToken = await signInWithGooglePopup();
      const separator = redirect.includes('?') ? '&' : '?';
      window.location.href = `${redirect}${separator}idToken=${encodeURIComponent(idToken)}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed. Please try again.');
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-7 shadow-2xl space-y-5">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
            Ekride Account
          </p>
          <h1 className="text-2xl font-bold">Sign in to {roleLabel}</h1>
          <p className="text-sm text-slate-400">
            Continue with your Google account to create or access your {roleLabel} profile.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading || !isAllowedRedirect}
          className="w-full rounded-xl bg-white text-slate-900 font-semibold py-3.5 px-4 flex items-center justify-center gap-3 hover:bg-slate-100 disabled:opacity-60 transition cursor-pointer"
        >
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-white text-xs font-bold">
            G
          </span>
          {loading ? 'Connecting to Google...' : 'Continue with Google'}
        </button>

        <p className="text-xs text-slate-500 text-center">
          After signing in, you will be returned automatically to the {roleLabel} app.
        </p>
      </div>
    </main>
  );
}
