'use client';

import { useEffect, useRef, useState } from 'react';
import type { ConfirmationResult } from 'firebase/auth';
import {
  confirmFirebasePhoneOtp,
  sendFirebasePhoneOtp,
  signInWithGooglePopup,
} from '@/lib/firebase';

const ALLOWED_SCHEMES = ['ekride://', 'ekride-captain://'];

export default function MobileAuthPage() {
  const [redirect, setRedirect] = useState('ekride://auth');
  const [mode, setMode] = useState<'choose' | 'phone'>('choose');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const autoTriggered = useRef(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const r = params.get('redirect');
      const m = params.get('mode');
      const p = params.get('phone');
      if (r) setRedirect(r);
      if (m === 'phone') setMode('phone');
      if (p) setPhone(p);
    }
  }, []);

  const roleLabel = redirect.startsWith('ekride-captain://') ? 'Ekride Captain' : 'Ekride Customer';
  const isAllowedRedirect = ALLOWED_SCHEMES.some((prefix) => redirect.startsWith(prefix));

  function finishWithToken(idToken: string) {
    const separator = redirect.includes('?') ? '&' : '?';
    window.location.href = `${redirect}${separator}idToken=${encodeURIComponent(idToken)}`;
  }

  async function handleGoogleSignIn() {
    if (!isAllowedRedirect) {
      setError('Invalid mobile redirect URI.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const idToken = await signInWithGooglePopup();
      finishWithToken(idToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed. Please try again.');
      setLoading(false);
    }
  }

  async function handleSendPhoneOtp(e?: React.FormEvent) {
    e?.preventDefault();
    if (!isAllowedRedirect) {
      setError('Invalid mobile redirect URI.');
      return;
    }
    const cleanDigits = phone.replace(/[^0-9+]/g, '');
    const e164 = cleanDigits.startsWith('+')
      ? cleanDigits
      : `+91${cleanDigits.replace(/^0+/, '')}`;
    if (!/^\+\d{8,15}$/.test(e164)) {
      setError('Enter a valid 10-digit mobile number (e.g. +919876543210).');
      return;
    }

    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const result = await sendFirebasePhoneOtp('recaptcha-container', e164);
      setConfirmation(result);
      setInfo(`Firebase SMS OTP sent to ${e164}. Enter the 6-digit code below.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send Firebase OTP';
      if (msg.includes('operation-not-allowed')) {
        setError(
          'Firebase Phone Auth is disabled in Firebase Console. Enable Phone under Authentication -> Sign-in method, then retry.'
        );
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyPhoneOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!confirmation) return;
    if (otp.trim().length < 4) {
      setError('Enter the 6-digit OTP received via SMS.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const idToken = await confirmFirebasePhoneOtp(confirmation, otp.trim());
      finishWithToken(idToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired OTP');
      setLoading(false);
    }
  }

  useEffect(() => {
    if (mode === 'phone' && phone && !autoTriggered.current) {
      autoTriggered.current = true;
    }
  }, [mode, phone]);

  return (
    <main className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-7 shadow-2xl space-y-5">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
            Ekride Account • Firebase Auth
          </p>
          <h1 className="text-2xl font-bold">Sign in to {roleLabel}</h1>
          <p className="text-sm text-slate-400">
            Sign in with Google or Firebase Phone OTP to access your {roleLabel} profile.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-950 p-1 border border-slate-800 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode('choose');
              setError(null);
            }}
            className={`rounded-lg py-2 transition cursor-pointer ${
              mode === 'choose' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Google Sign-In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('phone');
              setError(null);
            }}
            className={`rounded-lg py-2 transition cursor-pointer ${
              mode === 'phone' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Firebase Phone OTP
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        {info && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">
            {info}
          </div>
        )}

        {mode === 'choose' ? (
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
        ) : !confirmation ? (
          <form onSubmit={handleSendPhoneOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Mobile Number (+91)
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div id="recaptcha-container" className="flex justify-center" />

            <button
              type="submit"
              disabled={loading || !isAllowedRedirect}
              className="w-full rounded-xl bg-emerald-600 text-white font-semibold py-3.5 px-4 hover:bg-emerald-500 disabled:opacity-60 transition cursor-pointer"
            >
              {loading ? 'Sending SMS OTP...' : 'Send Firebase SMS OTP'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyPhoneOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                6-Digit SMS OTP
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="123456"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-center text-lg tracking-widest font-bold text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-emerald-600 text-white font-semibold py-3.5 px-4 hover:bg-emerald-500 disabled:opacity-60 transition cursor-pointer"
            >
              {loading ? 'Verifying OTP...' : 'Verify OTP & Return to App'}
            </button>

            <button
              type="button"
              onClick={() => {
                setConfirmation(null);
                setOtp('');
                setInfo(null);
              }}
              className="w-full text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Change Phone Number
            </button>
          </form>
        )}

        <p className="text-xs text-slate-500 text-center">
          Verified securely by Firebase Auth. You will return automatically to {roleLabel}.
        </p>
      </div>
    </main>
  );
}
