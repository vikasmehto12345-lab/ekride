import { z } from 'zod';

// ============================================================================
// 1. Core Enums & Primitive Value Types
// ============================================================================

export const USER_ROLES = ['customer', 'captain', 'admin', 'super_admin'] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

export const SERVICE_TYPES = ['bike', 'auto', 'cab', 'parcel', 'truck'] as const;
export const serviceTypeSchema = z.enum(SERVICE_TYPES);
export type ServiceType = z.infer<typeof serviceTypeSchema>;

export const BOOKING_STATUSES = [
  'searching',
  'assigned',
  'arriving',
  'picked_up',
  'in_transit',
  'completed',
  'cancelled',
] as const;
export const bookingStatusSchema = z.enum(BOOKING_STATUSES);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export const VEHICLE_TYPES = [
  'bike_standard',
  'bike_ev',
  'auto_standard',
  'cab_mini',
  'cab_sedan',
  'cab_suv',
  'parcel_2w',
  'parcel_3w',
  'truck_tata_ace',
  'truck_8ft',
  'truck_14ft',
  'truck_17ft',
] as const;
export const vehicleTypeSchema = z.enum(VEHICLE_TYPES);
export type VehicleType = z.infer<typeof vehicleTypeSchema>;

export const PAYMENT_STATUSES = [
  'pending',
  'authorized',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
] as const;
export const paymentStatusSchema = z.enum(PAYMENT_STATUSES);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

export const PAYMENT_METHODS = ['cash', 'wallet', 'upi', 'card', 'netbanking'] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

export const TICKET_STATUSES = [
  'open',
  'in_progress',
  'waiting_user',
  'resolved',
  'closed',
] as const;
export const ticketStatusSchema = z.enum(TICKET_STATUSES);
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

export const KYC_STATUSES = [
  'pending',
  'under_review',
  'approved',
  'rejected',
  'suspended',
] as const;
export const kycStatusSchema = z.enum(KYC_STATUSES);
export type KycStatus = z.infer<typeof kycStatusSchema>;

export const KYC_DOC_TYPES = [
  'driving_license',
  'vehicle_rc',
  'insurance',
  'aadhaar_or_id',
  'pan_card',
  'profile_selfie',
  'vehicle_photo',
  'permit',
] as const;
export const kycDocTypeSchema = z.enum(KYC_DOC_TYPES);
export type KycDocType = z.infer<typeof kycDocTypeSchema>;

export const TICKET_CATEGORIES = [
  'fare_dispute',
  'captain_behavior',
  'customer_behavior',
  'lost_item',
  'parcel_damage',
  'payment_issue',
  'kyc_help',
  'app_bug',
  'other',
] as const;
export const ticketCategorySchema = z.enum(TICKET_CATEGORIES);
export type TicketCategory = z.infer<typeof ticketCategorySchema>;

export const TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const ticketPrioritySchema = z.enum(TICKET_PRIORITIES);
export type TicketPriority = z.infer<typeof ticketPrioritySchema>;

export const DISCOUNT_TYPES = ['flat', 'percentage'] as const;
export const discountTypeSchema = z.enum(DISCOUNT_TYPES);
export type DiscountType = z.infer<typeof discountTypeSchema>;

export const CANCELLED_BY_ACTORS = ['customer', 'captain', 'admin', 'system'] as const;
export const cancelledBySchema = z.enum(CANCELLED_BY_ACTORS);
export type CancelledBy = z.infer<typeof cancelledBySchema>;

export const ADDRESS_LABELS = ['home', 'work', 'other'] as const;
export const addressLabelSchema = z.enum(ADDRESS_LABELS);
export type AddressLabel = z.infer<typeof addressLabelSchema>;

export const WALLET_TX_TYPES = ['credit', 'debit', 'hold', 'release'] as const;
export const walletTxTypeSchema = z.enum(WALLET_TX_TYPES);
export type WalletTxType = z.infer<typeof walletTxTypeSchema>;

export const WALLET_TX_CATEGORIES = [
  'topup',
  'trip_earning',
  'trip_payment',
  'commission',
  'withdrawal',
  'refund',
  'bonus',
  'penalty',
] as const;
export const walletTxCategorySchema = z.enum(WALLET_TX_CATEGORIES);
export type WalletTxCategory = z.infer<typeof walletTxCategorySchema>;

// ============================================================================
// 2. Shared Geo & Common Schemas
// ============================================================================

export const SLA_TARGETS = {
  OTP_DELIVERY_MAX_MS: 10_000,
  CAPTAIN_ASSIGN_MAX_MS: 30_000,
  TRACKING_INTERVAL_MS: 3_000,
  UPTIME_TARGET_PCT: 99.9,
} as const;

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{7,15}$/, 'Phone number must be 7 to 15 digits');

export const countryCodeSchema = z
  .string()
  .trim()
  .regex(/^\+[0-9]{1,4}$/, 'Country code must look like +91')
  .default('+91');

export const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .max(1000)
  .refine((u) => /^https?:\/\//i.test(u), 'URL must use http:// or https://');

export const moneyAmountSchema = z
  .number()
  .finite()
  .min(0.01, 'Amount must be at least 0.01')
  .max(1000000)
  .refine(
    (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6,
    'Amount must have at most 2 decimal places'
  );

export const geoCoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type GeoPoint = z.infer<typeof geoCoordinatesSchema>;

export const locationPointSchema = geoCoordinatesSchema.extend({
  address: z.string().trim().min(1).max(500),
  landmark: z.string().trim().max(160).optional(),
  city: z.string().trim().max(80).optional(),
});
export type LocationPoint = z.infer<typeof locationPointSchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  message?: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface HealthCheckResponse {
  status: 'ok' | 'degraded';
  service: string;
  timestamp: string;
  uptimeSeconds: number;
  dependencies?: {
    database: 'up' | 'down';
    cache: 'up' | 'down';
    telemetry: 'up' | 'down' | 'disabled';
    storage: 'local' | 'cloud';
  };
}

// ============================================================================
// 3. Module 1: Auth Schemas & Interfaces
// ============================================================================

export const sendOtpSchema = z.object({
  countryCode: countryCodeSchema,
  phone: phoneSchema,
  role: userRoleSchema.optional(),
  channel: z.enum(['sms', 'whatsapp']).optional().default('sms'),
});
export type SendOtpInput = z.input<typeof sendOtpSchema>;
export type SendOtpPayload = z.infer<typeof sendOtpSchema>;

export const verifyOtpSchema = z.object({
  countryCode: countryCodeSchema,
  phone: phoneSchema,
  otp: z.string().trim().regex(/^[0-9]{4,6}$/, 'OTP must be 4 to 6 digits'),
  role: userRoleSchema.optional(),
  fullName: z.string().trim().min(1).max(120).optional(),
  deviceId: z.string().trim().max(128).optional(),
  fcmToken: z.string().trim().max(512).optional(),
});
export type VerifyOtpInput = z.input<typeof verifyOtpSchema>;
export type VerifyOtpPayload = z.infer<typeof verifyOtpSchema>;

export const refreshTokenSchema = z.object({
  refreshToken: z.string().trim().min(10),
});
export type RefreshTokenPayload = z.infer<typeof refreshTokenSchema>;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

export interface AuthUser {
  id: string;
  countryCode: string;
  phone: string;
  email: string | null;
  fullName: string | null;
  role: UserRole;
  avatarUrl: string | null;
  isVerified: boolean;
  isActive: boolean;
}

export interface AuthSessionResponse {
  user: AuthUser;
  tokens: AuthTokens;
  isNewUser: boolean;
}

// ============================================================================
// 4. Module 2: User Schemas & Interfaces
// ============================================================================

export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().email().max(255).optional(),
    avatarUrl: httpUrlSchema.optional(),
    fcmToken: z.string().trim().max(512).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'At least one profile field must be provided',
  });
export type UpdateProfilePayload = z.infer<typeof updateProfileSchema>;

export const addressSchema = z.object({
  label: addressLabelSchema.default('other'),
  customLabel: z.string().trim().max(80).optional(),
  formattedAddress: z.string().trim().min(3).max(500),
  landmark: z.string().trim().max(160).optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  city: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(20).optional(),
  isDefault: z.boolean().default(false),
});
export type AddressInput = z.input<typeof addressSchema>;
export type AddressPayload = z.infer<typeof addressSchema>;

export interface UserProfile extends AuthUser {
  referralCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserAddress {
  id: string;
  userId: string;
  label: AddressLabel;
  customLabel: string | null;
  formattedAddress: string;
  landmark: string | null;
  lat: number;
  lng: number;
  city: string | null;
  postalCode: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// 5. Module 3: Fare Schemas & Interfaces
// ============================================================================

export const fareEstimateSchema = z.object({
  city: z.string().trim().min(2).max(80),
  serviceType: serviceTypeSchema,
  vehicleType: vehicleTypeSchema.optional(),
  pickup: geoCoordinatesSchema.extend({ address: z.string().optional() }),
  drop: geoCoordinatesSchema.extend({ address: z.string().optional() }),
  distanceKm: z.number().positive().max(2000).optional(),
  durationMin: z.number().positive().max(5000).optional(),
  couponCode: z.string().trim().max(40).optional(),
  scheduledAt: z.string().datetime().optional(),
  helperCount: z.number().int().min(0).max(4).default(0),
  weightKg: z.number().positive().max(10000).optional(),
});
export type FareEstimateInput = z.input<typeof fareEstimateSchema>;
export type FareEstimatePayload = z.infer<typeof fareEstimateSchema>;

export interface CityPricing {
  id: string;
  city: string;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  currency: string;
  baseFare: number;
  baseDistanceKm: number;
  perKmRate: number;
  perMinuteRate: number;
  minimumFare: number;
  bookingFee: number;
  cancellationFee: number;
  surgeMultiplier: number;
  nightSurchargeMultiplier: number;
  nightStartHour: number;
  nightEndHour: number;
  taxRatePct: number;
  platformCommissionPct: number;
  isActive: boolean;
}

export interface FareEstimateBreakdown {
  currency: string;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  distanceKm: number;
  durationMin: number;
  baseFare: number;
  distanceCharge: number;
  timeCharge: number;
  surgeAmount: number;
  nightSurcharge: number;
  bookingFee: number;
  helperCharge: number;
  discountAmount: number;
  taxAmount: number;
  totalFare: number;
  appliedSurgeMultiplier: number;
  isNightTariff: boolean;
}

// ============================================================================
// 6. Module 8 & 9 Sub-Schemas
// ============================================================================

export const parcelPayloadBaseSchema = z.object({
  senderName: z.string().trim().min(2).max(120),
  senderPhone: phoneSchema,
  recipientName: z.string().trim().min(2).max(120),
  recipientPhone: phoneSchema,
  packageCategory: z.string().trim().min(2).max(60),
  packageDescription: z.string().trim().max(500).optional(),
  weightKg: z.number().positive().max(50),
  declaredValue: z.number().min(0).max(100000).default(0),
  isFragile: z.boolean().default(false),
  requiresSignature: z.boolean().default(false),
});

export const createParcelSchema = z.object({
  city: z.string().trim().min(2).max(80),
  vehicleType: z.enum(['parcel_2w', 'parcel_3w']).default('parcel_2w'),
  pickup: locationPointSchema,
  drop: locationPointSchema,
  paymentMethod: paymentMethodSchema.default('upi'),
  couponCode: z.string().trim().max(40).optional(),
  scheduledAt: z.string().datetime().optional(),
  ...parcelPayloadBaseSchema.shape,
});
export type CreateParcelInput = z.input<typeof createParcelSchema>;
export type CreateParcelPayload = z.infer<typeof createParcelSchema>;

export const parcelOtpSchema = z.object({
  bookingId: z.string().uuid(),
  stage: z.enum(['pickup', 'delivery']).optional(),
  otp: z.string().trim().regex(/^[0-9]{4,6}$/, 'OTP must be 4 to 6 digits'),
  proofPhotoUrl: httpUrlSchema.optional(),
});
export type ParcelOtpPayload = z.infer<typeof parcelOtpSchema>;

export interface ParcelDetailsRecord {
  id: string;
  bookingId: string;
  senderName: string;
  senderPhone: string;
  recipientName: string;
  recipientPhone: string;
  packageCategory: string;
  packageDescription: string | null;
  weightKg: number;
  declaredValue: number;
  isFragile: boolean;
  requiresSignature: boolean;
  pickupOtp: string;
  deliveryOtp: string;
  pickupProofUrl: string | null;
  deliveryProofUrl: string | null;
  pickupVerifiedAt: string | null;
  deliveryVerifiedAt: string | null;
}

export const TRUCK_VEHICLE_TYPES = [
  'truck_tata_ace',
  'truck_8ft',
  'truck_14ft',
  'truck_17ft',
] as const;

export const bookTruckSchema = z.object({
  city: z.string().trim().min(2).max(80),
  vehicleType: z.enum(TRUCK_VEHICLE_TYPES),
  pickup: locationPointSchema,
  drop: locationPointSchema,
  paymentMethod: paymentMethodSchema.default('upi'),
  couponCode: z.string().trim().max(40).optional(),
  scheduledAt: z.string().datetime().optional(),
  cargoDescription: z.string().trim().min(3).max(500),
  estimatedWeightKg: z.number().positive().max(10000).optional(),
  helperCount: z.number().int().min(0).max(4).default(0),
  pickupFloor: z.number().int().min(0).max(100).default(0),
  dropFloor: z.number().int().min(0).max(100).default(0),
  hasLiftPickup: z.boolean().default(false),
  hasLiftDrop: z.boolean().default(false),
  loadingUnloadingNotes: z.string().trim().max(500).optional(),
  cargoPhotoUrl: httpUrlSchema.optional(),
});
export type BookTruckInput = z.input<typeof bookTruckSchema>;
export type BookTruckPayload = z.infer<typeof bookTruckSchema>;

export interface TruckVehicle {
  id: string;
  vehicleType: (typeof TRUCK_VEHICLE_TYPES)[number];
  displayName: string;
  capacityKg: number;
  volumeCft: number | null;
  dimensionsFt: string;
  baseFare: number;
  perKmRate: number;
  perMinuteRate: number;
  helperChargePerPerson: number;
  maxHelpers: number;
  imageUrl: string | null;
  description: string | null;
  isActive: boolean;
}

export interface TruckBookingDetails {
  id: string;
  bookingId: string;
  truckVehicleId: string | null;
  vehicleType: VehicleType;
  cargoDescription: string;
  estimatedWeightKg: number | null;
  helperCount: number;
  helperTotalCharge: number;
  pickupFloor: number;
  dropFloor: number;
  hasLiftPickup: boolean;
  hasLiftDrop: boolean;
  loadingUnloadingNotes: string | null;
  cargoPhotoUrl: string | null;
}

// ============================================================================
// 7. Module 4: Booking Schemas & Interfaces
// ============================================================================

export const createBookingSchema = z.object({
  serviceType: serviceTypeSchema,
  vehicleType: vehicleTypeSchema,
  city: z.string().trim().min(2).max(80),
  pickup: locationPointSchema,
  drop: locationPointSchema,
  paymentMethod: paymentMethodSchema.default('cash'),
  couponCode: z.string().trim().max(40).optional(),
  scheduledAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).optional(),
  parcel: parcelPayloadBaseSchema.optional(),
  truck: z
    .object({
      cargoDescription: z.string().trim().min(3).max(500),
      estimatedWeightKg: z.number().positive().max(10000).optional(),
      helperCount: z.number().int().min(0).max(4).default(0),
      pickupFloor: z.number().int().min(0).max(100).default(0),
      dropFloor: z.number().int().min(0).max(100).default(0),
      hasLiftPickup: z.boolean().default(false),
      hasLiftDrop: z.boolean().default(false),
      loadingUnloadingNotes: z.string().trim().max(500).optional(),
    })
    .optional(),
});
export type CreateBookingInput = z.input<typeof createBookingSchema>;
export type CreateBookingPayload = z.infer<typeof createBookingSchema>;

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});
export type CancelBookingPayload = z.infer<typeof cancelBookingSchema>;

export interface BookingRecord {
  id: string;
  bookingCode: string;
  customerId: string;
  captainId: string | null;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  status: BookingStatus;
  city: string;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  dropAddress: string;
  dropLat: number;
  dropLng: number;
  estimatedDistanceKm: number;
  estimatedDurationMin: number;
  actualDistanceKm: number | null;
  actualDurationMin: number | null;
  estimatedFare: number;
  discountAmount: number;
  taxAmount: number;
  finalFare: number | null;
  currency: string;
  couponId: string | null;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  rideOtp: string | null;
  scheduledAt: string | null;
  assignedAt: string | null;
  arrivedAt: string | null;
  pickedUpAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: CancelledBy | null;
  cancellationReason: string | null;
  cancellationFee: number;
  notes: string | null;
  parcelDetails?: ParcelDetailsRecord | null;
  truckDetails?: TruckBookingDetails | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// 8. Module 5: Matching Schemas & Interfaces
// ============================================================================

export const findCaptainSchema = z.object({
  bookingId: z.string().uuid(),
  radiusKm: z.number().positive().max(50).default(5),
  maxCandidates: z.number().int().min(1).max(20).default(5),
});
export type FindCaptainInput = z.input<typeof findCaptainSchema>;
export type FindCaptainPayload = z.infer<typeof findCaptainSchema>;

export const captainResponseSchema = z.object({
  bookingId: z.string().uuid(),
  action: z.enum(['accept', 'reject']).optional(),
  rejectionReason: z.string().trim().max(240).optional(),
  currentLat: z.number().min(-90).max(90).optional(),
  currentLng: z.number().min(-180).max(180).optional(),
});
export type CaptainResponsePayload = z.infer<typeof captainResponseSchema>;

export interface MatchedCaptainCandidate {
  captainId: string;
  userId: string;
  fullName: string | null;
  vehicleType: VehicleType;
  vehicleNumber: string | null;
  ratingAvg: number;
  distanceFromPickupKm: number;
  etaMinutes: number;
}

export interface DispatchOfferEvent {
  bookingId: string;
  bookingCode: string;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  pickup: LocationPoint;
  drop: LocationPoint;
  estimatedDistanceKm: number;
  estimatedFare: number;
  currency: string;
  expiresAt: string;
}

// ============================================================================
// 9. Module 6: Tracking Schemas & Interfaces
// ============================================================================

export const locationUpdateSchema = z.object({
  bookingId: z.string().uuid().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).optional(),
  speedKmh: z.number().min(0).max(250).optional(),
  accuracyM: z.number().min(0).max(5000).optional(),
  timestamp: z.string().datetime().optional(),
});
export type LocationUpdatePayload = z.infer<typeof locationUpdateSchema>;

export interface TrackingEvent {
  bookingId: string;
  captainId: string;
  lat: number;
  lng: number;
  heading: number | null;
  speedKmh: number | null;
  etaMinutes: number | null;
  distanceRemainingKm: number | null;
  status: BookingStatus;
  timestamp: string;
}

// ============================================================================
// 10. Module 7: Payment & Wallet Schemas & Interfaces
// ============================================================================

export const createPaymentSchema = z.object({
  bookingId: z.string().uuid(),
  amount: moneyAmountSchema,
  currency: z.string().trim().min(3).max(10).default('INR'),
  method: paymentMethodSchema,
});
export type CreatePaymentInput = z.input<typeof createPaymentSchema>;
export type CreatePaymentPayload = z.infer<typeof createPaymentSchema>;

export const verifyPaymentSchema = z.object({
  paymentId: z.string().uuid(),
  gatewayOrderId: z.string().trim().min(1).max(120),
  gatewayPaymentId: z.string().trim().min(1).max(120),
  gatewaySignature: z.string().trim().min(1).max(255),
});
export type VerifyPaymentPayload = z.infer<typeof verifyPaymentSchema>;

export const withdrawWalletSchema = z
  .object({
    amount: moneyAmountSchema.refine((v) => v <= 500000, 'Withdrawal limit is 500000'),
    payoutMethod: z.enum(['upi', 'bank_transfer']).default('upi'),
    upiId: z.string().trim().min(3).max(120).optional(),
    bankAccount: z
      .object({
        accountHolderName: z.string().trim().min(2).max(120),
        accountNumber: z.string().trim().min(6).max(32),
        ifscCode: z.string().trim().min(4).max(20),
        bankName: z.string().trim().min(2).max(120).optional(),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.payoutMethod === 'upi' && !data.upiId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['upiId'],
        message: 'upiId is required when payoutMethod is upi',
      });
    }
    if (data.payoutMethod === 'bank_transfer' && !data.bankAccount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bankAccount'],
        message: 'bankAccount is required when payoutMethod is bank_transfer',
      });
    }
  });
export type WithdrawWalletInput = z.input<typeof withdrawWalletSchema>;
export type WithdrawWalletPayload = z.infer<typeof withdrawWalletSchema>;

export interface PaymentRecord {
  id: string;
  bookingId: string | null;
  userId: string;
  amount: number;
  currency: string;
  method: PaymentMethod;
  status: PaymentStatus;
  gatewayProvider: string;
  gatewayOrderId: string | null;
  gatewayPaymentId: string | null;
  refundAmount: number;
  refundReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WalletRecord {
  id: string;
  userId: string;
  balance: number;
  lockedBalance: number;
  currency: string;
  isFrozen: boolean;
  updatedAt: string;
}

export interface WalletTransactionRecord {
  id: string;
  walletId: string;
  bookingId: string | null;
  paymentId: string | null;
  txType: WalletTxType;
  category: WalletTxCategory;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  status: 'pending' | 'completed' | 'failed' | 'reversed';
  referenceId: string | null;
  description: string | null;
  createdAt: string;
}

// ============================================================================
// 11. Module 10: Captain Schemas & Interfaces
// ============================================================================

export const kycUploadSchema = z.object({
  docType: kycDocTypeSchema,
  docNumber: z.string().trim().max(80).optional(),
  fileKey: z.string().trim().min(3).max(500),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  expiresAt: z.string().date().optional(),
  contentBase64: z.string().max(15_000_000).optional(),
});
export type KycUploadPayload = z.infer<typeof kycUploadSchema>;

export const onlineToggleSchema = z.object({
  isOnline: z.boolean(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  city: z.string().trim().min(2).max(80).optional(),
});
export type OnlineTogglePayload = z.infer<typeof onlineToggleSchema>;

export interface CaptainKycDocument {
  id: string;
  captainId: string;
  docType: KycDocType;
  docNumber: string | null;
  fileKey: string;
  mimeType: string;
  status: KycStatus;
  rejectionReason: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CaptainProfile {
  id: string;
  userId: string;
  vehicleType: VehicleType;
  serviceTypes: ServiceType[];
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleNumber: string | null;
  vehicleColor: string | null;
  licenseNumber: string | null;
  licenseExpiry: string | null;
  city: string;
  kycStatus: KycStatus;
  kycRejectionReason: string | null;
  isOnline: boolean;
  isAvailable: boolean;
  currentLat: number | null;
  currentLng: number | null;
  ratingAvg: number;
  totalTrips: number;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// 12. Module 11: Rating Schemas & Interfaces
// ============================================================================

export const submitRatingSchema = z.object({
  bookingId: z.string().uuid(),
  score: z.number().int().min(1).max(5),
  tags: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  comment: z.string().trim().max(500).optional(),
});
export type SubmitRatingInput = z.input<typeof submitRatingSchema>;
export type SubmitRatingPayload = z.infer<typeof submitRatingSchema>;

export interface RatingRecord {
  id: string;
  bookingId: string;
  raterId: string;
  rateeId: string;
  raterRole: 'customer' | 'captain';
  score: number;
  tags: string[];
  comment: string | null;
  createdAt: string;
}

// ============================================================================
// 13. Module 12: Admin Schemas & Interfaces
// ============================================================================

export const approveCaptainSchema = z.object({
  captainId: z.string().uuid(),
  decision: z.enum(['approved', 'rejected', 'suspended']),
  rejectionReason: z.string().trim().max(500).optional(),
  docDecisions: z
    .array(
      z.object({
        docId: z.string().uuid(),
        status: z.enum(['approved', 'rejected']),
        rejectionReason: z.string().trim().max(300).optional(),
      })
    )
    .optional(),
});
export type ApproveCaptainPayload = z.infer<typeof approveCaptainSchema>;

export const createCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .transform((v) => v.toUpperCase()),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(500).optional(),
  discountType: discountTypeSchema,
  discountValue: z.number().positive().max(100000),
  maxDiscount: z.number().positive().max(100000).optional(),
  minOrderAmount: z.number().min(0).max(100000).default(0),
  serviceTypes: z.array(serviceTypeSchema).optional(),
  city: z.string().trim().max(80).optional(),
  usageLimit: z.number().int().positive().optional(),
  perUserLimit: z.number().int().positive().default(1),
  validFrom: z.string().datetime().optional(),
  validUntil: z.string().datetime(),
  isActive: z.boolean().default(true),
});
export type CreateCouponInput = z.input<typeof createCouponSchema>;
export type CreateCouponPayload = z.infer<typeof createCouponSchema>;

export const adminRefundSchema = z.object({
  paymentId: z.string().uuid(),
  bookingId: z.string().uuid().optional(),
  amount: moneyAmountSchema,
  reason: z.string().trim().min(3).max(500),
  refundToWallet: z.boolean().default(true),
});
export type AdminRefundInput = z.input<typeof adminRefundSchema>;
export type AdminRefundPayload = z.infer<typeof adminRefundSchema>;

export interface CouponRecord {
  id: string;
  code: string;
  title: string;
  description: string | null;
  discountType: DiscountType;
  discountValue: number;
  maxDiscount: number | null;
  minOrderAmount: number;
  serviceTypes: ServiceType[] | null;
  city: string | null;
  usageLimit: number | null;
  perUserLimit: number;
  usedCount: number;
  validFrom: string;
  validUntil: string;
  isActive: boolean;
}

export interface AdminDashboardMetrics {
  activeBookings: number;
  completedBookingsToday: number;
  onlineCaptains: number;
  pendingKycApprovals: number;
  openSupportTickets: number;
  grossRevenueToday: number;
  paymentSuccessRatePct: number;
  currency: string;
}

// ============================================================================
// 14. Module 13: Support Schemas & Interfaces
// ============================================================================

export const createTicketSchema = z.object({
  bookingId: z.string().uuid().optional(),
  category: ticketCategorySchema,
  priority: ticketPrioritySchema.default('medium'),
  subject: z.string().trim().min(4).max(200),
  description: z.string().trim().min(10).max(2000),
});
export type CreateTicketInput = z.input<typeof createTicketSchema>;
export type CreateTicketPayload = z.infer<typeof createTicketSchema>;

export interface SupportTicketRecord {
  id: string;
  ticketCode: string;
  userId: string;
  bookingId: string | null;
  assignedAdminId: string | null;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  subject: string;
  description: string;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// 15. Deterministic Geo & Fare Utilities (Web, API, Mobile Parity)
// ============================================================================

const EARTH_RADIUS_KM = 6371;

const DEFAULT_AVERAGE_SPEED_KMH: Record<ServiceType, number> = {
  bike: 28,
  auto: 24,
  cab: 26,
  parcel: 27,
  truck: 20,
};

const ROAD_DETOUR_FACTOR = 1.25;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function roundTwo(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function haversineKm(from: GeoPoint, to: GeoPoint): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export interface FareCouponInput {
  discountType: DiscountType;
  discountValue: number;
  maxDiscount?: number | null;
  minOrderAmount?: number;
}

export interface CalculateFareEstimateInput {
  pricing: Pick<
    CityPricing,
    | 'serviceType'
    | 'vehicleType'
    | 'currency'
    | 'baseFare'
    | 'baseDistanceKm'
    | 'perKmRate'
    | 'perMinuteRate'
    | 'minimumFare'
    | 'bookingFee'
    | 'surgeMultiplier'
    | 'nightSurchargeMultiplier'
    | 'nightStartHour'
    | 'nightEndHour'
    | 'taxRatePct'
  >;
  pickup?: GeoPoint;
  drop?: GeoPoint;
  distanceKm?: number;
  durationMin?: number;
  helperCount?: number;
  helperChargePerPerson?: number;
  coupon?: FareCouponInput | null;
  hourOfDay?: number;
}

function isWithinNightWindow(hour: number, startHour: number, endHour: number): boolean {
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return normalized >= startHour && normalized < endHour;
  }
  return normalized >= startHour || normalized < endHour;
}

export function calculateFareEstimate(input: CalculateFareEstimateInput): FareEstimateBreakdown {
  const { pricing } = input;

  let rawDistanceKm = input.distanceKm;
  if (rawDistanceKm === undefined) {
    if (!input.pickup || !input.drop) {
      throw new Error('Either distanceKm or both pickup and drop coordinates must be provided');
    }
    rawDistanceKm = haversineKm(input.pickup, input.drop) * ROAD_DETOUR_FACTOR;
  }
  const distanceKm = Math.max(0, roundTwo(rawDistanceKm));

  const speedKmh = DEFAULT_AVERAGE_SPEED_KMH[pricing.serviceType] ?? 24;
  const rawDurationMin =
    input.durationMin !== undefined
      ? input.durationMin
      : Math.max(3, Math.ceil((distanceKm / speedKmh) * 60));
  const durationMin = Math.max(0, Math.round(rawDurationMin));

  const extraKm = Math.max(0, distanceKm - pricing.baseDistanceKm);
  const distanceCharge = roundTwo(extraKm * pricing.perKmRate);
  const timeCharge = roundTwo(durationMin * pricing.perMinuteRate);

  const preMultiplierFare = roundTwo(
    Math.max(pricing.minimumFare, pricing.baseFare + distanceCharge + timeCharge)
  );

  const effectiveSurge = Math.max(1, pricing.surgeMultiplier);
  const surgeAmount = roundTwo(preMultiplierFare * (effectiveSurge - 1));

  const isNightTariff =
    input.hourOfDay !== undefined &&
    pricing.nightSurchargeMultiplier > 1 &&
    isWithinNightWindow(input.hourOfDay, pricing.nightStartHour, pricing.nightEndHour);

  const nightSurcharge = isNightTariff
    ? roundTwo((preMultiplierFare + surgeAmount) * (pricing.nightSurchargeMultiplier - 1))
    : 0;

  const bookingFee = roundTwo(Math.max(0, pricing.bookingFee));
  const helperCharge = roundTwo(
    Math.max(0, (input.helperCount ?? 0) * (input.helperChargePerPerson ?? 0))
  );

  const subtotalBeforeDiscount = roundTwo(
    preMultiplierFare + surgeAmount + nightSurcharge + bookingFee + helperCharge
  );

  let discountAmount = 0;
  if (input.coupon) {
    const minOrder = input.coupon.minOrderAmount ?? 0;
    if (subtotalBeforeDiscount >= minOrder) {
      const rawDiscount =
        input.coupon.discountType === 'flat'
          ? input.coupon.discountValue
          : subtotalBeforeDiscount * (input.coupon.discountValue / 100);
      const cappedByMax =
        input.coupon.maxDiscount != null
          ? Math.min(rawDiscount, input.coupon.maxDiscount)
          : rawDiscount;
      discountAmount = roundTwo(Math.max(0, Math.min(subtotalBeforeDiscount, cappedByMax)));
    }
  }

  const taxableAmount = Math.max(0, roundTwo(subtotalBeforeDiscount - discountAmount));
  const taxAmount = roundTwo(taxableAmount * (Math.max(0, pricing.taxRatePct) / 100));
  const totalFare = roundTwo(taxableAmount + taxAmount);

  return {
    currency: pricing.currency,
    serviceType: pricing.serviceType,
    vehicleType: pricing.vehicleType,
    distanceKm,
    durationMin,
    baseFare: roundTwo(pricing.baseFare),
    distanceCharge,
    timeCharge,
    surgeAmount,
    nightSurcharge,
    bookingFee,
    helperCharge,
    discountAmount,
    taxAmount,
    totalFare,
    appliedSurgeMultiplier: effectiveSurge,
    isNightTariff,
  };
}
