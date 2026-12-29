import type {
  AdminRefundInput,
  ApiErrorResponse,
  ApiSuccessResponse,
  ApproveCaptainPayload,
  AuthUser,
  CouponRecord,
  CreateCouponInput,
  PaymentRecord,
} from '@ekride/shared';
import type {
  AdminDashboardPayload,
  AdminTicketItem,
  BookingDetailPayload,
  CityPricingPayload,
} from '@/types/admin';

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'https://ekride-api-328117386234.asia-southeast1.run.app'
).replace(/\/$/, '');

export const WS_BASE_URL = (
  process.env.NEXT_PUBLIC_WS_URL ||
  API_BASE_URL.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://')
).replace(/\/$/, '');

export interface AdminMemorySession {
  user: AuthUser;
  accessToken: string;
}

let inMemorySession: AdminMemorySession | null = null;
let refreshPromise: Promise<AdminMemorySession | null> | null = null;

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getInMemoryUser(): AuthUser | null {
  return inMemorySession?.user ?? null;
}

export function clearInMemorySession(): void {
  inMemorySession = null;
}

async function rawFetch<T>(
  baseUrl: string,
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
    cache: 'no-store',
  });

  const json = (await res.json().catch(() => null)) as
    | ApiSuccessResponse<T>
    | ApiErrorResponse
    | null;

  if (!res.ok || !json || json.success === false) {
    const errPayload = json && 'error' in json ? json.error : null;
    throw new ApiRequestError(
      res.status,
      errPayload?.code || 'HTTP_ERROR',
      errPayload?.message || `Request failed with status ${res.status}`,
      errPayload?.details
    );
  }

  return json.data;
}

async function refreshAccessSession(): Promise<AdminMemorySession | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const data = await rawFetch<{
        user: AuthUser;
        accessToken: string;
        expiresInSeconds: number;
      }>('', '/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
      });
      inMemorySession = {
        user: data.user,
        accessToken: data.accessToken,
      };
      return inMemorySession;
    } catch {
      inMemorySession = null;
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function authedFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!inMemorySession) {
    await refreshAccessSession();
  }
  if (!inMemorySession) {
    throw new ApiRequestError(401, 'NO_SESSION', 'Admin sign-in is required');
  }

  try {
    return await rawFetch<T>(API_BASE_URL, path, options, inMemorySession.accessToken);
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 401) {
      const refreshed = await refreshAccessSession();
      if (refreshed) {
        return rawFetch<T>(API_BASE_URL, path, options, refreshed.accessToken);
      }
    }
    throw err;
  }
}

export const adminApi = {
  sendOtp(payload: { countryCode: string; phone: string; role?: 'admin' | 'super_admin' }) {
    return rawFetch<{ sent: boolean; expiresInSeconds: number; devOtp?: string }>(
      API_BASE_URL,
      '/auth/send-otp',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async verifyOtp(payload: {
    countryCode: string;
    phone: string;
    otp: string;
    role?: 'admin' | 'super_admin';
  }): Promise<AuthUser> {
    const data = await rawFetch<{
      user: AuthUser;
      accessToken: string;
      expiresInSeconds: number;
    }>('', '/api/auth/verify', {
      method: 'POST',
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    inMemorySession = {
      user: data.user,
      accessToken: data.accessToken,
    };
    return data.user;
  },

  async loginWithFirebaseToken(idToken: string): Promise<AuthUser> {
    const data = await rawFetch<{
      user: AuthUser;
      accessToken: string;
      expiresInSeconds: number;
    }>('', '/api/auth/firebase', {
      method: 'POST',
      credentials: 'same-origin',
      body: JSON.stringify({ idToken, role: 'admin' }),
    });
    inMemorySession = {
      user: data.user,
      accessToken: data.accessToken,
    };
    return data.user;
  },

  async restoreSession(): Promise<AuthUser | null> {
    try {
      const data = await rawFetch<{
        user: AuthUser;
        accessToken: string;
        expiresInSeconds: number;
      }>('', '/api/auth/session', {
        method: 'GET',
        credentials: 'same-origin',
      });
      inMemorySession = {
        user: data.user,
        accessToken: data.accessToken,
      };
      return data.user;
    } catch {
      inMemorySession = null;
      return null;
    }
  },

  async logout(): Promise<void> {
    inMemorySession = null;
    await fetch('/api/auth/session', {
      method: 'DELETE',
      credentials: 'same-origin',
    }).catch(() => {});
  },

  getDashboard(city?: string) {
    const qs = city && city !== 'all' ? `?city=${encodeURIComponent(city)}` : '';
    return authedFetch<AdminDashboardPayload>(`/admin/dashboard${qs}`);
  },

  getCityZones() {
    return authedFetch<import('@/types/admin').CityZoneItem[]>('/admin/zones');
  },

  upsertCityZone(payload: {
    id?: string;
    city: string;
    centerLat: number;
    centerLng: number;
    serviceRadiusKm: number;
    isActive: boolean;
    isLocked: boolean;
    lockExclusive: boolean;
    cityHeadName?: string | null;
    cityHeadPhone?: string | null;
    cityHeadEmail?: string | null;
  }) {
    return authedFetch<import('@/types/admin').CityZoneItem>('/admin/zones/upsert', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  toggleCityZone(payload: {
    zoneId?: string;
    city?: string;
    isActive?: boolean;
    isLocked?: boolean;
    lockExclusive?: boolean;
  }) {
    return authedFetch<import('@/types/admin').CityZoneItem>('/admin/zones/toggle', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  settleCaptainCash(payload: { captainId: string; amount?: number }) {
    return authedFetch<{
      captainId: string;
      previousCashInHand: number;
      cashInHand: number;
      unlocked: boolean;
    }>('/admin/captain/settle-cash', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async fetchKycDocBlobUrl(docId: string): Promise<{ url: string; contentType: string }> {
    if (!inMemorySession) {
      await refreshAccessSession();
    }
    if (!inMemorySession) {
      throw new ApiRequestError(401, 'NO_SESSION', 'Admin sign-in is required');
    }
    const endpoint = `${API_BASE_URL}/captain/kyc/${encodeURIComponent(docId)}/file`;
    let res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${inMemorySession.accessToken}` },
      cache: 'no-store',
    });
    if (res.status === 401) {
      const refreshed = await refreshAccessSession();
      if (refreshed) {
        res = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${refreshed.accessToken}` },
          cache: 'no-store',
        });
      }
    }
    if (!res.ok) {
      throw new ApiRequestError(res.status, 'KYC_FILE_ERROR', 'KYC document file is not uploaded or unavailable');
    }
    const blob = await res.blob();
    return {
      url: URL.createObjectURL(blob),
      contentType: res.headers.get('content-type') || blob.type || 'image/jpeg',
    };
  },

  upsertStickerAd(payload: {
    id?: string;
    title: string;
    subtitle?: string | null;
    badgeText?: string;
    promoCode?: string | null;
    targetAudience?: 'customer' | 'captain' | 'all';
    city?: string | null;
    bgColor?: string;
    textColor?: string;
    imageUrl?: string | null;
    ctaLabel?: string | null;
    ctaUrl?: string | null;
    priority?: number;
    isActive?: boolean;
  }) {
    return authedFetch<import('@/types/admin').StickerAdItem>('/admin/ads/upsert', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  toggleStickerAd(payload: { id: string; isActive: boolean }) {
    return authedFetch<import('@/types/admin').StickerAdItem>('/admin/ads/toggle', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteStickerAd(id: string) {
    return authedFetch<{ deleted: boolean; id: string }>(`/admin/ads/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getBookingById(id: string) {
    return authedFetch<BookingDetailPayload>(`/bookings/${encodeURIComponent(id)}`);
  },

  approveCaptain(payload: ApproveCaptainPayload) {
    return authedFetch('/admin/captain/approve', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCityPricing(city: string) {
    return authedFetch<CityPricingPayload>(`/pricing/city/${encodeURIComponent(city)}`);
  },

  createCoupon(payload: CreateCouponInput) {
    return authedFetch<CouponRecord>('/admin/coupon/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  issueRefund(payload: AdminRefundInput) {
    return authedFetch<PaymentRecord>('/admin/refund', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getTicketById(id: string) {
    return authedFetch<AdminTicketItem>(`/support/ticket/${encodeURIComponent(id)}`);
  },

  async createTrackingWsUrl(bookingId: string): Promise<string> {
    const res = await authedFetch<{ ticket: string; expiresInSeconds: number }>(
      '/auth/ws-ticket',
      {
        method: 'POST',
        body: JSON.stringify({ bookingId }),
      }
    );
    return `${WS_BASE_URL}/tracking/${encodeURIComponent(bookingId)}?ticket=${encodeURIComponent(
      res.ticket
    )}`;
  },
};
