'use client';

import React, { useState } from 'react';
import { ArrowRight, KeyRound, Loader2, ShieldCheck, Smartphone, Zap } from 'lucide-react';
import type { AuthUser } from '@ekride/shared';
import { adminApi, ApiRequestError } from '@/lib/api';
import { signInWithGooglePopup } from '@/lib/firebase';

interface AdminLoginGateProps {
  onAuthenticated: (user: AuthUser) => void;
}

const DEMO_LOGIN_ENABLED =
  process.env.NODE_ENV !== 'production' ||
  process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === 'true';

export function AdminLoginGate({ onAuthenticated }: AdminLoginGateProps) {
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('9000000001');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await adminApi.sendOtp({
        countryCode: countryCode.trim(),
        phone: phone.trim(),
        role: 'admin',
      });
      setDevOtpHint(res.devOtp ?? null);
      if (res.devOtp) {
        setOtp(res.devOtp);
      }
      setStep('otp');
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const user = await adminApi.verifyOtp({
        countryCode: countryCode.trim(),
        phone: phone.trim(),
        otp: otp.trim(),
        role: 'admin',
      });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'OTP verification failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoAdminSignIn() {
    setError(null);
    setLoading(true);
    try {
      const demoPhone = '9000000001';
      const demoCode = '+91';
      const otpRes = await adminApi.sendOtp({
        countryCode: demoCode,
        phone: demoPhone,
        role: 'admin',
      });
      if (!otpRes.devOtp) {
        setCountryCode(demoCode);
        setPhone(demoPhone);
        setStep('otp');
        setError('Enter the OTP sent to the demo admin number to complete sign-in.');
        return;
      }
      const user = await adminApi.verifyOtp({
        countryCode: demoCode,
        phone: demoPhone,
        otp: otpRes.devOtp,
        role: 'admin',
      });
      onAuthenticated(user);
    } catch (err) {
      setError(
        err instanceof ApiRequestError
          ? err.message
          : 'Unable to reach Ekride API on localhost:4000'
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setLoading(true);
    try {
      const idToken = await signInWithGooglePopup();
      const user = await adminApi.loginWithFirebaseToken(idToken);
      onAuthenticated(user);
    } catch (err) {
      setError(
        err instanceof ApiRequestError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Google Sign-In failed'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
            <ShieldCheck className="h-6 w-6 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Ekride Operations Control
            </h1>
            <p className="text-sm text-slate-500">
              Admin & Dispatch Command Center
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-slate-900">
              {step === 'phone' ? 'Admin OTP Sign-In' : 'Enter Verification Code'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {step === 'phone'
                ? 'Authenticate with an authorized Ekride admin mobile number.'
                : `Enter the 6-digit OTP sent to ${countryCode} ${phone}.`}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          {devOtpHint && step === 'otp' && (
            <div className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
              Development OTP: <span className="font-mono-data font-semibold">{devOtpHint}</span>
            </div>
          )}

          {step === 'phone' ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-phone"
                  className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-600"
                >
                  Admin Mobile Number
                </label>
                <div className="flex gap-2">
                  <input
                    id="admin-country-code"
                    type="text"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="font-mono-data w-20 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                    aria-label="Country code"
                  />
                  <div className="relative flex-1">
                    <Smartphone className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      id="admin-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="9000000001"
                      className="font-mono-data w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <button
                id="btn-send-otp"
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    Send Admin OTP
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-otp"
                  className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-600"
                >
                  6-Digit OTP
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    id="admin-otp"
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="123456"
                    className="font-mono-data w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm tracking-widest text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStep('phone');
                    setError(null);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Back
                </button>
                <button
                  id="btn-verify-otp"
                  type="submit"
                  disabled={loading}
                  className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    'Verify & Enter Control Panel'
                  )}
                </button>
              </div>
            </form>
          )}

          <div className="mt-6 border-t border-slate-200 pt-5 space-y-3">
            <button
              id="btn-google-admin-signin"
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4 text-blue-600" />
              Sign in with Google
            </button>

            {DEMO_LOGIN_ENABLED && (
              <div>
                <button
                  id="btn-demo-admin-signin"
                  type="button"
                  onClick={handleDemoAdminSignIn}
                  disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-60"
                >
                  <Zap className="h-4 w-4 text-emerald-600" />
                  Demo Admin Sign-In (+91 9000000001)
                </button>
                <p className="mt-2 text-center text-xs text-slate-500">
                  Uses seeded <span className="font-mono-data">super_admin</span> account on local dev API
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
