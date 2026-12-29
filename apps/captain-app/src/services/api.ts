import {
  cancelBookingSchema,
  captainResponseSchema,
  kycUploadSchema,
  locationUpdateSchema,
  onlineToggleSchema,
  parcelOtpSchema,
  sendOtpSchema,
  submitRatingSchema,
  verifyOtpSchema,
  withdrawWalletSchema,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type AuthSessionResponse,
  type AuthTokens,
  type BookingRecord,
  type BookingStatus,
  type CancelBookingPayload,
  type CaptainKycDocument,
  type CaptainProfile,
  type CaptainResponsePayload,
  type DispatchOfferEvent,
  type KycStatus,
  type KycUploadPayload,
  type LocationUpdatePayload,
  type OnlineTogglePayload,
  type ParcelOtpPayload,
  type RatingRecord,
  type SendOtpInput,
  type SubmitRatingInput,
  type TrackingEvent,
  type VerifyOtpInput,
  type WalletRecord,
  type WalletTransactionRecord,
  type WithdrawWalletInput,
} from '@ekride/shared';
import * as storage from './storage';

const IS_DEV =
  typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';

export function getApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!IS_DEV) {
    if (!configured || !configured.startsWith('https://')) {
      throw new ApiClientError(
        'Configuration error: EXPO_PUBLIC_API_URL must be configured with https:// in production builds.',
        500,
        'INVALID_API_CONFIG'
      );
    }
    return configured;
  }
  return configured || 'http://localhost:4000';
}

export function getWsBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_WS_URL?.trim().replace(/\/+$/, '');
  if (!IS_DEV) {
    if (!configured || !configured.startsWith('wss://')) {
      throw new ApiClientError(
        'Configuration error: EXPO_PUBLIC_WS_URL must be configured with wss:// in production builds.',
        500,
        'INVALID_WS_CONFIG'
      );
    }
    return configured;
  }
  return configured || 'ws://localhost:4000';
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status = 500, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  retryOnAuthFailure?: boolean;
};

type RefreshResult =
  | { status: 'refreshed'; accessToken: string }
  | { status: 'invalid' }
  | { status: 'transient_error' };

let inFlightRefresh: Promise<RefreshResult> | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setOnUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

function unwrapEnvelope<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'success' in payload &&
    (payload as { success?: unknown }).success === true &&
    'data' in payload
  ) {
    return (payload as ApiSuccessResponse<T>).data;
  }
  return payload as T;
}

async function refreshAccessToken(): Promise<RefreshResult> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = (async (): Promise<RefreshResult> => {
    try {
      const refreshToken = await storage.getRefreshToken();
      if (!refreshToken) {
        await storage.clearSession();
        onUnauthorizedCallback?.();
        return { status: 'invalid' };
      }

      const apiBaseUrl = getApiBaseUrl();
      const response = await fetch(`${apiBaseUrl}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });

      if (response.status === 401 || response.status === 403) {
        await storage.clearSession();
        onUnauthorizedCallback?.();
        return { status: 'invalid' };
      }

      if (!response.ok) {
        return { status: 'transient_error' };
      }

      const json = (await response.json()) as unknown;
      const data = unwrapEnvelope<{ tokens?: AuthTokens } & Partial<AuthTokens>>(json);
      const nextTokens: AuthTokens | null = data.tokens
        ? data.tokens
        : data.accessToken && data.refreshToken
          ? {
              accessToken: data.accessToken,
              refreshToken: data.refreshToken,
              expiresInSeconds: data.expiresInSeconds ?? 900,
            }
          : null;

      if (!nextTokens) {
        return { status: 'transient_error' };
      }

      await storage.saveTokens(nextTokens);
      return { status: 'refreshed', accessToken: nextTokens.accessToken };
    } catch {
      return { status: 'transient_error' };
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true, retryOnAuthFailure = true } = options;
  const apiBaseUrl = getApiBaseUrl();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (auth) {
    const token = await storage.getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network request failed';
    throw new ApiClientError(`Unable to reach Ekride server (${msg})`, 0, 'NETWORK_ERROR');
  }

  if (response.status === 401 && auth && retryOnAuthFailure) {
    const refreshResult = await refreshAccessToken();
    if (refreshResult.status === 'refreshed') {
      return request<T>(path, { ...options, retryOnAuthFailure: false });
    }
    if (refreshResult.status === 'invalid') {
      throw new ApiClientError('Session expired. Please sign in again.', 401, 'UNAUTHORIZED');
    }
    throw new ApiClientError(
      'Unable to refresh session while offline or server is unavailable. Please retry.',
      503,
      'REFRESH_UNAVAILABLE'
    );
  }

  let parsed: unknown = null;
  const rawText = await response.text();
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as unknown;
    } catch {
      parsed = rawText;
    }
  }

  if (!response.ok) {
    if (parsed && typeof parsed === 'object' && 'error' in parsed) {
      const apiErr = parsed as ApiErrorResponse;
      throw new ApiClientError(
        apiErr.error?.message || `Request failed (${response.status})`,
        response.status,
        apiErr.error?.code || 'API_ERROR',
        apiErr.error?.details
      );
    }
    const fallbackMessage =
      parsed && typeof parsed === 'object' && 'message' in parsed
        ? String((parsed as { message: unknown }).message)
        : `Request failed with status ${response.status}`;
    throw new ApiClientError(fallbackMessage, response.status, 'HTTP_ERROR', parsed);
  }

  return unwrapEnvelope<T>(parsed);
}

function extractBooking(data: unknown): BookingRecord {
  if (data && typeof data === 'object' && 'booking' in data) {
    return (data as { booking: BookingRecord }).booking;
  }
  return data as BookingRecord;
}

// ============================================================================
// Auth & KYC Endpoints
// ============================================================================

export interface SendOtpResponse {
  sent: boolean;
  channel?: 'sms' | 'whatsapp';
  expiresInSeconds?: number;
  whatsappDispatched?: boolean;
  whatsappDeepLink?: string;
  whatsappOtp?: string;
  devOtp?: string;
}

export async function sendOtp(input: SendOtpInput): Promise<SendOtpResponse> {
  const payload = sendOtpSchema.parse({ ...input, role: 'captain' });
  return request('/auth/send-otp', {
    method: 'POST',
    body: payload,
    auth: false,
  });
}

export async function verifyOtp(input: VerifyOtpInput): Promise<AuthSessionResponse> {
  const payload = verifyOtpSchema.parse({ ...input, role: 'captain' });
  const session = await request<AuthSessionResponse>('/auth/verify-otp', {
    method: 'POST',
    body: payload,
    auth: false,
  });
  await storage.saveSession(session);
  return session;
}

export async function firebaseLogin(
  idToken: string,
  fullName?: string
): Promise<AuthSessionResponse> {
  const session = await request<AuthSessionResponse>('/auth/firebase-login', {
    method: 'POST',
    body: { idToken, role: 'captain', ...(fullName ? { fullName } : {}) },
    auth: false,
  });
  await storage.saveSession(session);
  return session;
}

export function getGoogleMobileAuthUrl(
  redirectUri: string,
  mode: 'choose' | 'phone' = 'choose',
  phone?: string
): string {
  const base =
    process.env.EXPO_PUBLIC_ADMIN_URL?.trim().replace(/\/+$/, '') ||
    'https://ekride-admin-328117386234.asia-southeast1.run.app';
  let url = `${base}/mobile-auth?redirect=${encodeURIComponent(redirectUri)}&mode=${mode}`;
  if (phone && phone.trim()) {
    url += `&phone=${encodeURIComponent(phone.trim())}`;
  }
  return url;
}

export interface StickerAdItem {
  id: string;
  title: string;
  subtitle: string | null;
  badgeText: string;
  promoCode: string | null;
  targetAudience: 'customer' | 'captain' | 'all';
  city: string | null;
  bgColor: string;
  textColor: string;
  imageUrl: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
}

export async function getActiveStickerAds(city?: string): Promise<StickerAdItem[]> {
  const qs = city ? `&city=${encodeURIComponent(city)}` : '';
  const data = await request<StickerAdItem[]>(`/ads/active?audience=captain${qs}`, {
    auth: false,
  });
  return Array.isArray(data) ? data : [];
}

export async function logout(): Promise<void> {
  try {
    const [refreshToken, accessToken] = await Promise.all([
      storage.getRefreshToken(),
      storage.getAccessToken(),
    ]);
    if (refreshToken || accessToken) {
      const apiBaseUrl = getApiBaseUrl();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      await fetch(`${apiBaseUrl}/auth/logout`, {
        method: 'POST',
        headers,
        body: JSON.stringify(refreshToken ? { refreshToken } : {}),
      });
    }
  } catch {
    // Always clear local credentials even if offline
  } finally {
    await storage.clearSession();
  }
}

export interface CaptainKycOverview {
  captainId: string;
  kycStatus: KycStatus;
  kycRejectionReason: string | null;
  requiredDocTypes: string[];
  missingDocTypes: string[];
  allRequiredUploaded: boolean;
  docs: CaptainKycDocument[];
}

export async function getCaptainKycStatus(): Promise<CaptainKycOverview> {
  return request<CaptainKycOverview>('/captain/kyc');
}

export async function submitAllKycDocuments(): Promise<{
  submitted: boolean;
  captain: CaptainProfile;
  docs: CaptainKycDocument[];
}> {
  return request('/captain/kyc/submit', { method: 'POST', body: {} });
}

export async function uploadKycDocument(
  payload: KycUploadPayload
): Promise<CaptainKycDocument> {
  const validated = kycUploadSchema.parse(payload);
  const data = await request<CaptainKycDocument | { document: CaptainKycDocument }>(
    '/captain/kyc/upload',
    {
      method: 'POST',
      body: validated,
    }
  );
  if (data && typeof data === 'object' && 'document' in data) {
    return data.document;
  }
  return data;
}

// ============================================================================
// Duty, Earnings & Dispatch Request Endpoints
// ============================================================================

export interface CaptainEarningsSummary {
  todayEarnings: number;
  weeklyEarnings: number;
  completedTrips: number;
  ratingAvg: number;
  currency: string;
  cashInHand?: number;
  cashLimit?: number;
  cashLimitBlocked?: boolean;
  isOnline: boolean;
  kycStatus: KycStatus;
  captainProfile?: CaptainProfile | null;
  wallet?: WalletRecord | null;
  recentTransactions?: WalletTransactionRecord[];
  activeBooking?: BookingRecord | null;
  pendingOffers: DispatchOfferEvent[];
}

function normalizeOffer(item: Record<string, unknown>): DispatchOfferEvent | null {
  const bookingId = String(item.bookingId ?? item.id ?? '');
  if (!bookingId) return null;

  const pickupObj =
    item.pickup && typeof item.pickup === 'object'
      ? (item.pickup as { lat: number; lng: number; address: string })
      : {
          lat: Number(item.pickupLat ?? 12.9716),
          lng: Number(item.pickupLng ?? 77.5946),
          address: String(item.pickupAddress ?? 'Pickup Location'),
        };

  const dropObj =
    item.drop && typeof item.drop === 'object'
      ? (item.drop as { lat: number; lng: number; address: string })
      : {
          lat: Number(item.dropLat ?? 12.9352),
          lng: Number(item.dropLng ?? 77.6245),
          address: String(item.dropAddress ?? 'Drop Location'),
        };

  return {
    bookingId,
    bookingCode: String(item.bookingCode ?? bookingId.slice(0, 8).toUpperCase()),
    serviceType: (item.serviceType as DispatchOfferEvent['serviceType']) ?? 'cab',
    vehicleType: (item.vehicleType as DispatchOfferEvent['vehicleType']) ?? 'cab_mini',
    pickup: pickupObj,
    drop: dropObj,
    estimatedDistanceKm: Number(item.estimatedDistanceKm ?? 3.5),
    estimatedFare: Number(item.estimatedFare ?? 120),
    currency: String(item.currency ?? 'INR'),
    expiresAt: String(item.expiresAt ?? new Date(Date.now() + 30_000).toISOString()),
  };
}

export async function toggleOnline(
  payload: OnlineTogglePayload
): Promise<{
  isOnline: boolean;
  captain?: CaptainProfile;
  pendingOffers: DispatchOfferEvent[];
}> {
  const validated = onlineToggleSchema.parse(payload);
  const data = await request<
    Record<string, unknown> & {
      isOnline?: boolean;
      captain?: CaptainProfile;
      pendingOffers?: unknown[];
      offers?: unknown[];
    }
  >('/captain/online-toggle', {
    method: 'POST',
    body: validated,
  });

  const rawOffers = Array.isArray(data?.pendingOffers)
    ? data.pendingOffers
    : Array.isArray(data?.offers)
      ? data.offers
      : [];

  const pendingOffers = rawOffers
    .map((o) => (o && typeof o === 'object' ? normalizeOffer(o as Record<string, unknown>) : null))
    .filter((o): o is DispatchOfferEvent => o !== null);

  return {
    isOnline:
      typeof data?.isOnline === 'boolean'
        ? data.isOnline
        : Boolean(data?.captain?.isOnline ?? validated.isOnline),
    captain: data?.captain,
    pendingOffers,
  };
}

export async function getCaptainEarnings(): Promise<CaptainEarningsSummary> {
  const raw = await request<Record<string, unknown>>('/captain/earnings');

  const rawOffers = Array.isArray(raw.pendingOffers)
    ? raw.pendingOffers
    : Array.isArray(raw.offers)
      ? raw.offers
      : [];

  const pendingOffers = rawOffers
    .map((o) => (o && typeof o === 'object' ? normalizeOffer(o as Record<string, unknown>) : null))
    .filter((o): o is DispatchOfferEvent => o !== null);

  const captainProfile =
    raw.captain && typeof raw.captain === 'object'
      ? (raw.captain as CaptainProfile)
      : raw.profile && typeof raw.profile === 'object'
        ? (raw.profile as CaptainProfile)
        : null;

  const wallet =
    raw.wallet && typeof raw.wallet === 'object' ? (raw.wallet as WalletRecord) : null;

  const summary =
    raw.summary && typeof raw.summary === 'object'
      ? (raw.summary as Record<string, unknown>)
      : null;

  const recentTransactions = Array.isArray(raw.recentTransactions)
    ? (raw.recentTransactions as WalletTransactionRecord[])
    : Array.isArray(raw.transactions)
      ? (raw.transactions as WalletTransactionRecord[])
      : [];

  return {
    todayEarnings: Number(summary?.todayEarnings ?? raw.todayEarnings ?? raw.today ?? 0),
    weeklyEarnings: Number(
      summary?.weekEarnings ??
        summary?.weeklyEarnings ??
        raw.weekEarnings ??
        raw.weeklyEarnings ??
        raw.weeklyTotal ??
        raw.week ??
        0
    ),
    completedTrips: Number(
      summary?.completedBookingsCount ??
        summary?.completedTrips ??
        summary?.totalTrips ??
        raw.completedTrips ??
        raw.totalTrips ??
        captainProfile?.totalTrips ??
        0
    ),
    ratingAvg: Number(summary?.ratingAvg ?? raw.ratingAvg ?? raw.rating ?? captainProfile?.ratingAvg ?? 5),
    currency: String(summary?.currency ?? wallet?.currency ?? raw.currency ?? 'INR'),
    cashInHand: Number(summary?.cashInHand ?? raw.cashInHand ?? 0),
    cashLimit: Number(summary?.cashLimit ?? 1000),
    cashLimitBlocked: Boolean(summary?.cashLimitBlocked ?? Number(summary?.cashInHand ?? 0) >= 1000),
    isOnline: Boolean(raw.isOnline ?? captainProfile?.isOnline ?? false),
    kycStatus: (raw.kycStatus ?? captainProfile?.kycStatus ?? 'pending') as KycStatus,
    captainProfile,
    wallet,
    recentTransactions,
    activeBooking:
      raw.activeBooking && typeof raw.activeBooking === 'object'
        ? (raw.activeBooking as BookingRecord)
        : null,
    pendingOffers,
  };
}

export async function fetchIncomingRequests(): Promise<DispatchOfferEvent[]> {
  try {
    const raw = await request<unknown>('/captain/offers');
    const items: unknown[] = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && 'offers' in raw && Array.isArray((raw as { offers: unknown[] }).offers)
        ? (raw as { offers: unknown[] }).offers
        : raw && typeof raw === 'object' && 'items' in raw && Array.isArray((raw as { items: unknown[] }).items)
          ? (raw as { items: unknown[] }).items
          : [];

    return items
      .map((o) => (o && typeof o === 'object' ? normalizeOffer(o as Record<string, unknown>) : null))
      .filter((o): o is DispatchOfferEvent => o !== null);
  } catch {
    return [];
  }
}

export async function acceptBooking(payload: CaptainResponsePayload): Promise<BookingRecord> {
  const validated = captainResponseSchema.parse({ ...payload, action: 'accept' });
  const data = await request<unknown>('/captain/accept', {
    method: 'POST',
    body: validated,
  });
  return extractBooking(data);
}

export async function rejectBooking(payload: CaptainResponsePayload): Promise<{ rejected: boolean }> {
  const validated = captainResponseSchema.parse({ ...payload, action: 'reject' });
  return request<{ rejected: boolean }>('/captain/reject', {
    method: 'POST',
    body: validated,
  });
}

// ============================================================================
// Active Trip, 3s Location Telemetry & OTP Verification Endpoints
// ============================================================================

export async function updateCaptainLocation(
  payload: LocationUpdatePayload
): Promise<{ recorded?: boolean; tracking?: TrackingEvent }> {
  const validated = locationUpdateSchema.parse(payload);
  return request('/captain/location/update', {
    method: 'POST',
    body: validated,
  });
}

export async function updateBookingStatus(
  bookingId: string,
  payload: {
    status: BookingStatus;
    otp?: string;
    actualDistanceKm?: number;
    actualDurationMin?: number;
  }
): Promise<BookingRecord> {
  const data = await request<unknown>(`/bookings/${encodeURIComponent(bookingId)}/status`, {
    method: 'PATCH',
    body: payload,
  });
  return extractBooking(data);
}

export async function verifyParcelPickupOtp(payload: ParcelOtpPayload): Promise<BookingRecord> {
  const validated = parcelOtpSchema.parse({ ...payload, stage: 'pickup' });
  const data = await request<unknown>('/parcel/pickup-otp', {
    method: 'POST',
    body: validated,
  });
  return extractBooking(data);
}

export async function verifyParcelDeliveryOtp(payload: ParcelOtpPayload): Promise<BookingRecord> {
  const validated = parcelOtpSchema.parse({ ...payload, stage: 'delivery' });
  const data = await request<unknown>('/parcel/delivery-otp', {
    method: 'POST',
    body: validated,
  });
  return extractBooking(data);
}

export async function getBooking(bookingId: string): Promise<BookingRecord> {
  const data = await request<unknown>(`/bookings/${encodeURIComponent(bookingId)}`);
  return extractBooking(data);
}

export async function cancelBooking(
  bookingId: string,
  payload: CancelBookingPayload
): Promise<BookingRecord> {
  const validated = cancelBookingSchema.parse(payload);
  const data = await request<unknown>(`/bookings/${encodeURIComponent(bookingId)}/cancel`, {
    method: 'POST',
    body: validated,
  });
  return extractBooking(data);
}

export async function submitRating(input: SubmitRatingInput): Promise<RatingRecord> {
  const payload = submitRatingSchema.parse(input);
  const data = await request<RatingRecord | { rating: RatingRecord }>('/rating/submit', {
    method: 'POST',
    body: payload,
  });
  if (data && typeof data === 'object' && 'rating' in data) {
    return data.rating;
  }
  return data;
}

// ============================================================================
// Wallet & Withdrawal Endpoints
// ============================================================================

export interface WalletBalanceResult {
  wallet: WalletRecord;
  transactions: WalletTransactionRecord[];
}

export async function getWalletBalance(): Promise<WalletBalanceResult> {
  const data = await request<
    WalletRecord | { wallet: WalletRecord; transactions?: WalletTransactionRecord[] }
  >('/wallet/balance');

  if (data && typeof data === 'object' && 'wallet' in data) {
    return {
      wallet: data.wallet,
      transactions: Array.isArray(data.transactions) ? data.transactions : [],
    };
  }

  return {
    wallet: data,
    transactions: [],
  };
}

export async function withdrawWallet(input: WithdrawWalletInput): Promise<{
  wallet?: WalletRecord;
  transaction?: WalletTransactionRecord;
  message?: string;
}> {
  const payload = withdrawWalletSchema.parse(input);
  return request('/wallet/withdraw', {
    method: 'POST',
    body: payload,
  });
}
