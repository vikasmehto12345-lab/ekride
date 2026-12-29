import { NextRequest, NextResponse } from 'next/server';
import type { ApiErrorResponse, ApiSuccessResponse, AuthSessionResponse } from '@ekride/shared';
import { getBackendApiUrl, setRefreshCookie } from '@/lib/serverAuth';

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: { code: 'INVALID_JSON', message: 'Malformed request body' },
      } satisfies ApiErrorResponse,
      { status: 400 }
    );
  }

  const backendRes = await fetch(`${getBackendApiUrl()}/auth/firebase-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });

  const payload = (await backendRes.json().catch(() => null)) as
    | ApiSuccessResponse<AuthSessionResponse>
    | ApiErrorResponse
    | null;

  if (!backendRes.ok || !payload || payload.success === false) {
    return NextResponse.json(
      payload ?? {
        success: false,
        error: { code: 'AUTH_FAILED', message: 'Google sign-in failed' },
      },
      { status: backendRes.status || 500 }
    );
  }

  const { user, tokens } = payload.data;
  if (user.role !== 'admin' && user.role !== 'super_admin') {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Admin privileges required',
        },
      } satisfies ApiErrorResponse,
      { status: 403 }
    );
  }

  const res = NextResponse.json({
    success: true,
    data: {
      user,
      accessToken: tokens.accessToken,
      expiresInSeconds: tokens.expiresInSeconds,
    },
  });
  setRefreshCookie(res, tokens.refreshToken);
  return res;
}
