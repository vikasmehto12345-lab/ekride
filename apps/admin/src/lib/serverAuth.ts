import { NextResponse } from 'next/server';

export const REFRESH_COOKIE_NAME = 'ekride_admin_refresh';

export function getBackendApiUrl(): string {
  const defaultUrl =
    process.env.NODE_ENV === 'production'
      ? 'https://ekride-api-328117386234.asia-southeast1.run.app'
      : 'http://localhost:4000';
  return (
    process.env.INTERNAL_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    defaultUrl
  ).replace(/\/$/, '');
}

export function setRefreshCookie(res: NextResponse, refreshToken: string): void {
  res.cookies.set(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 86400,
  });
}

export function clearRefreshCookie(res: NextResponse): void {
  res.cookies.set(REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 0,
  });
}
