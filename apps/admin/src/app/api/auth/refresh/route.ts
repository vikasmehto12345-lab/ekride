import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { ApiErrorResponse, ApiSuccessResponse, AuthTokens, AuthUser } from '@ekride/shared';
import {
  clearRefreshCookie,
  getBackendApiUrl,
  REFRESH_COOKIE_NAME,
  setRefreshCookie,
} from '@/lib/serverAuth';

export async function POST() {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE_NAME)?.value;

  if (!refreshToken) {
    return NextResponse.json(
      {
        success: false,
        error: { code: 'NO_REFRESH_TOKEN', message: 'Session expired' },
      } satisfies ApiErrorResponse,
      { status: 401 }
    );
  }

  const backendRes = await fetch(`${getBackendApiUrl()}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
    cache: 'no-store',
  });

  const payload = (await backendRes.json().catch(() => null)) as
    | ApiSuccessResponse<{ user: AuthUser; tokens: AuthTokens }>
    | ApiErrorResponse
    | null;

  if (!backendRes.ok || !payload || payload.success === false) {
    const res = NextResponse.json(
      payload ?? {
        success: false,
        error: { code: 'REFRESH_FAILED', message: 'Unable to refresh session' },
      },
      { status: 401 }
    );
    clearRefreshCookie(res);
    return res;
  }

  const res = NextResponse.json({
    success: true,
    data: {
      user: payload.data.user,
      accessToken: payload.data.tokens.accessToken,
      expiresInSeconds: payload.data.tokens.expiresInSeconds,
    },
  });
  setRefreshCookie(res, payload.data.tokens.refreshToken);
  return res;
}
