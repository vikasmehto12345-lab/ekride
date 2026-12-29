import {
  addressSchema,
  bookTruckSchema,
  cancelBookingSchema,
  createBookingSchema,
  createParcelSchema,
  createPaymentSchema,
  createTicketSchema,
  fareEstimateSchema,
  findCaptainSchema,
  sendOtpSchema,
  submitRatingSchema,
  verifyOtpSchema,
  verifyPaymentSchema,
  type AddressInput,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type AuthSessionResponse,
  type AuthTokens,
  type BookingRecord,
  type BookTruckInput,
  type CancelBookingPayload,
  type CreateBookingInput,
  type CreateParcelInput,
  type CreatePaymentInput,
  type CreateTicketInput,
  type FareEstimateBreakdown,
  type FareEstimateInput,
  type FindCaptainInput,
  type MatchedCaptainCandidate,
  type PaginatedResult,
  type PaymentRecord,
  type RatingRecord,
  type SendOtpInput,
  type SubmitRatingInput,
  type SupportTicketRecord,
  type TrackingEvent,
  type TruckVehicle,
  type UserAddress,
  type UserProfile,
  type VerifyOtpInput,
  type VerifyPaymentPayload,
  type WalletRecord,
  type WalletTransactionRecord,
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
// Auth & User Endpoints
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
  const payload = sendOtpSchema.parse({ ...input, role: input.role ?? 'customer' });
  return request('/auth/send-otp', {
    method: 'POST',
    body: payload,
    auth: false,
  });
}

export async function verifyOtp(input: VerifyOtpInput): Promise<AuthSessionResponse> {
  const payload = verifyOtpSchema.parse({ ...input, role: input.role ?? 'customer' });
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
    body: { idToken, role: 'customer', ...(fullName ? { fullName } : {}) },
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
  const data = await request<StickerAdItem[]>(`/ads/active?audience=customer${qs}`, {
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

export async function createWsTicket(bookingId?: string): Promise<string> {
  const data = await request<{ ticket?: string; wsTicket?: string }>('/auth/ws-ticket', {
    method: 'POST',
    body: bookingId ? { bookingId } : {},
  });
  const ticket = data?.ticket ?? data?.wsTicket;
  if (!ticket) {
    throw new ApiClientError('Missing WebSocket ticket from server', 500, 'WS_TICKET_ERROR');
  }
  return ticket;
}

export async function getUserProfile(): Promise<UserProfile> {
  const data = await request<UserProfile | { user: UserProfile }>('/user/profile');
  if (data && typeof data === 'object' && 'user' in data) {
    return data.user;
  }
  return data;
}

export async function getSavedAddresses(): Promise<UserAddress[]> {
  const data = await request<
    UserAddress[] | { addresses: UserAddress[] } | { items: UserAddress[] }
  >('/user/addresses');
  if (Array.isArray(data)) return data;
  if (data && 'addresses' in data && Array.isArray(data.addresses)) return data.addresses;
  if (data && 'items' in data && Array.isArray(data.items)) return data.items;
  return [];
}

export async function saveAddress(input: AddressInput): Promise<UserAddress> {
  const payload = addressSchema.parse(input);
  const data = await request<UserAddress | { address: UserAddress }>('/user/addresses', {
    method: 'POST',
    body: payload,
  });
  if (data && typeof data === 'object' && 'address' in data) {
    return data.address;
  }
  return data;
}

// ============================================================================
// Fare, Truck & Booking Endpoints
// ============================================================================

export async function getTruckVehicles(): Promise<TruckVehicle[]> {
  const data = await request<
    TruckVehicle[] | { vehicles: TruckVehicle[] } | { items: TruckVehicle[] }
  >('/truck/vehicles');
  if (Array.isArray(data)) return data;
  if (data && 'vehicles' in data && Array.isArray(data.vehicles)) return data.vehicles;
  if (data && 'items' in data && Array.isArray(data.items)) return data.items;
  return [];
}

export async function estimateFare(input: FareEstimateInput): Promise<FareEstimateBreakdown> {
  const payload = fareEstimateSchema.parse(input);
  const data = await request<
    | FareEstimateBreakdown
    | { breakdown?: FareEstimateBreakdown; estimate?: FareEstimateBreakdown }
  >('/fare/estimate', {
    method: 'POST',
    body: payload,
  });
  if (data && typeof data === 'object') {
    if ('breakdown' in data && data.breakdown) {
      return data.breakdown;
    }
    if ('estimate' in data && data.estimate) {
      return data.estimate;
    }
  }
  return data as FareEstimateBreakdown;
}

export async function createBooking(input: CreateBookingInput): Promise<BookingRecord> {
  const payload = createBookingSchema.parse(input);
  const data = await request<unknown>('/bookings/create', {
    method: 'POST',
    body: payload,
  });
  return extractBooking(data);
}

export async function createParcelBooking(input: CreateParcelInput): Promise<BookingRecord> {
  const payload = createParcelSchema.parse(input);
  const data = await request<unknown>('/parcel/create', {
    method: 'POST',
    body: payload,
  });
  return extractBooking(data);
}

export async function bookTruck(input: BookTruckInput): Promise<BookingRecord> {
  const payload = bookTruckSchema.parse(input);
  const data = await request<unknown>('/truck/book', {
    method: 'POST',
    body: payload,
  });
  return extractBooking(data);
}

export interface FindCaptainResult {
  booking?: BookingRecord;
  candidates: MatchedCaptainCandidate[];
  assignedCaptain?: MatchedCaptainCandidate | null;
}

export async function findCaptain(input: FindCaptainInput): Promise<FindCaptainResult> {
  const payload = findCaptainSchema.parse(input);
  const data = await request<
    | FindCaptainResult
    | MatchedCaptainCandidate[]
    | { candidates?: MatchedCaptainCandidate[]; booking?: BookingRecord; captain?: MatchedCaptainCandidate }
  >('/matching/find-captain', {
    method: 'POST',
    body: payload,
  });

  if (Array.isArray(data)) {
    return { candidates: data, assignedCaptain: data[0] ?? null };
  }
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
  const assignedCaptain =
    'assignedCaptain' in data && data.assignedCaptain
      ? data.assignedCaptain
      : 'captain' in data && data.captain
        ? data.captain
        : candidates[0] ?? null;
  return {
    booking: data?.booking,
    candidates,
    assignedCaptain,
  };
}

export async function getBooking(bookingId: string): Promise<BookingRecord> {
  const data = await request<unknown>(`/bookings/${encodeURIComponent(bookingId)}`);
  return extractBooking(data);
}

export async function getBookingHistory(params?: {
  page?: number;
  limit?: number;
}): Promise<PaginatedResult<BookingRecord>> {
  const query = new URLSearchParams();
  if (params?.page) query.set('page', String(params.page));
  if (params?.limit) query.set('limit', String(params.limit));
  const suffix = query.toString() ? `?${query.toString()}` : '';

  const data = await request<
    | PaginatedResult<BookingRecord>
    | BookingRecord[]
    | { bookings: BookingRecord[]; total?: number }
  >(`/bookings/history${suffix}`);

  if (Array.isArray(data)) {
    return {
      items: data,
      page: 1,
      limit: data.length || 20,
      total: data.length,
      totalPages: 1,
    };
  }
  if ('items' in data && Array.isArray(data.items)) {
    return data;
  }
  if ('bookings' in data && Array.isArray(data.bookings)) {
    return {
      items: data.bookings,
      page: 1,
      limit: data.bookings.length || 20,
      total: data.total ?? data.bookings.length,
      totalPages: 1,
    };
  }
  return { items: [], page: 1, limit: 20, total: 0, totalPages: 1 };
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

// ============================================================================
// Payments, Wallet, Ratings & Support Endpoints
// ============================================================================

export interface PaymentCheckoutPayload extends PaymentRecord {
  amountPaise?: number;
  checkoutUrl?: string;
  upiIntentUrl?: string;
}

export interface CityZoneInfo {
  id: string;
  city: string;
  centerLat: number;
  centerLng: number;
  serviceRadiusKm: number;
  isActive: boolean;
  isLocked: boolean;
  lockExclusive: boolean;
  cityHeadName: string | null;
}

export async function getActiveZones(): Promise<CityZoneInfo[]> {
  const data = await request<
    CityZoneInfo[] | { lockedCity?: CityZoneInfo | null; zones?: CityZoneInfo[] }
  >('/zones/active', { auth: false });
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.zones)) return data.zones;
  return [];
}

export async function getBookingPayment(
  bookingId: string
): Promise<PaymentCheckoutPayload | null> {
  const data = await request<PaymentCheckoutPayload | null>(
    `/payments/booking/${encodeURIComponent(bookingId)}`
  );
  return data ?? null;
}

export async function createPayment(input: CreatePaymentInput): Promise<PaymentCheckoutPayload> {
  const payload = createPaymentSchema.parse(input);
  const data = await request<PaymentCheckoutPayload | { payment: PaymentCheckoutPayload }>(
    '/payments/create',
    {
      method: 'POST',
      body: payload,
    }
  );
  if (data && typeof data === 'object' && 'payment' in data) {
    return data.payment;
  }
  return data;
}

export async function verifyPayment(payload: VerifyPaymentPayload): Promise<PaymentCheckoutPayload> {
  const validated = verifyPaymentSchema.parse(payload);
  const data = await request<PaymentCheckoutPayload | { payment: PaymentCheckoutPayload }>(
    '/payments/verify',
    {
      method: 'POST',
      body: validated,
    }
  );
  if (data && typeof data === 'object' && 'payment' in data) {
    return data.payment;
  }
  return data;
}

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

export async function createSupportTicket(
  input: CreateTicketInput
): Promise<SupportTicketRecord> {
  const payload = createTicketSchema.parse(input);
  const data = await request<SupportTicketRecord | { ticket: SupportTicketRecord }>(
    '/support/ticket',
    {
      method: 'POST',
      body: payload,
    }
  );
  if (data && typeof data === 'object' && 'ticket' in data) {
    return data.ticket;
  }
  return data;
}

export async function getSupportTicket(ticketId: string): Promise<SupportTicketRecord> {
  const data = await request<SupportTicketRecord | { ticket: SupportTicketRecord }>(
    `/support/ticket/${encodeURIComponent(ticketId)}`
  );
  if (data && typeof data === 'object' && 'ticket' in data) {
    return data.ticket;
  }
  return data;
}

// ============================================================================
// WebSocket Live Tracking Helper (WS /tracking/:booking_id)
// ============================================================================

export interface TrackingSocketCallbacks {
  onTracking: (event: TrackingEvent) => void;
  onStatusChange?: (status: 'connecting' | 'connected' | 'disconnected' | 'error') => void;
  onError?: (message: string) => void;
}

export interface TrackingSocketHandle {
  close: () => void;
}

export function connectTrackingSocket(
  bookingId: string,
  callbacks: TrackingSocketCallbacks
): TrackingSocketHandle {
  let closedByClient = false;
  let socket: WebSocket | null = null;

  const openSocket = async () => {
    callbacks.onStatusChange?.('connecting');
    let wsBaseUrl: string;
    let ticket: string;
    try {
      wsBaseUrl = getWsBaseUrl();
      ticket = await createWsTicket(bookingId);
    } catch (err) {
      if (closedByClient) return;
      callbacks.onStatusChange?.('error');
      callbacks.onError?.(
        err instanceof Error ? err.message : 'Unable to initialize secure tracking stream'
      );
      return;
    }

    if (closedByClient) return;

    const url = `${wsBaseUrl}/tracking/${encodeURIComponent(bookingId)}?ticket=${encodeURIComponent(ticket)}`;

    try {
      socket = new WebSocket(url);
    } catch (err) {
      callbacks.onStatusChange?.('error');
      callbacks.onError?.(err instanceof Error ? err.message : 'WebSocket connection failed');
      return;
    }

    socket.onopen = () => {
      callbacks.onStatusChange?.('connected');
    };

    socket.onmessage = (event) => {
      try {
        const raw = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!raw || typeof raw !== 'object') return;

        const candidate =
          'data' in raw && raw.data && typeof raw.data === 'object'
            ? raw.data
            : 'payload' in raw && raw.payload && typeof raw.payload === 'object'
              ? raw.payload
              : raw;

        if (
          typeof candidate.lat === 'number' &&
          typeof candidate.lng === 'number' &&
          typeof candidate.status === 'string'
        ) {
          callbacks.onTracking(candidate as TrackingEvent);
        }
      } catch {
        // Ignore malformed telemetry frame
      }
    };

    socket.onerror = () => {
      callbacks.onStatusChange?.('error');
      callbacks.onError?.('Live tracking stream encountered a connection error');
    };

    socket.onclose = () => {
      if (!closedByClient) {
        callbacks.onStatusChange?.('disconnected');
      }
    };
  };

  void openSocket();

  return {
    close: () => {
      closedByClient = true;
      if (socket && socket.readyState <= WebSocket.OPEN) {
        socket.close();
      }
      socket = null;
    },
  };
}
