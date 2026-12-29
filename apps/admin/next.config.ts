import type { NextConfig } from 'next';

function extractOrigin(rawUrl: string | undefined, fallback: string): string {
  try {
    return new URL(rawUrl || fallback).origin;
  } catch {
    return fallback;
  }
}

const apiHttpOrigin = extractOrigin(
  process.env.NEXT_PUBLIC_API_URL,
  'https://ekride-api-328117386234.asia-southeast1.run.app'
);
const apiWsOrigin = extractOrigin(
  process.env.NEXT_PUBLIC_WS_URL ||
    apiHttpOrigin.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://'),
  'wss://ekride-api-328117386234.asia-southeast1.run.app'
);

const cspHeader = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${
    process.env.NODE_ENV !== 'production' ? "'unsafe-eval' " : ''
  }https://apis.google.com https://www.gstatic.com https://www.google.com https://www.recaptcha.net`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://lh3.googleusercontent.com https://www.gstatic.com https://www.google.com",
  "font-src 'self' data:",
  `connect-src 'self' ${apiHttpOrigin} ${apiWsOrigin} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://www.google.com https://www.gstatic.com https://www.recaptcha.net`,
  "frame-src 'self' https://ardent-mark-dlhpf.firebaseapp.com https://accounts.google.com https://maps.google.com https://www.google.com https://www.recaptcha.net",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@ekride/shared'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(self)',
          },
          { key: 'Content-Security-Policy', value: cspHeader },
        ],
      },
    ];
  },
};

export default nextConfig;
