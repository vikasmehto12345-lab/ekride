import type { DatabaseSync } from 'node:sqlite';
import type {
  AddressLabel,
  AuthUser,
  BookingRecord,
  BookingStatus,
  CancelledBy,
  CaptainKycDocument,
  CaptainProfile,
  CityPricing,
  CouponRecord,
  DiscountType,
  KycDocType,
  KycStatus,
  ParcelDetailsRecord,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  RatingRecord,
  ServiceType,
  SupportTicketRecord,
  TicketCategory,
  TicketPriority,
  TicketStatus,
  TruckBookingDetails,
  TruckVehicle,
  UserAddress,
  UserProfile,
  UserRole,
  VehicleType,
  WalletRecord,
  WalletTransactionRecord,
  WalletTxCategory,
  WalletTxType,
} from '@ekride/shared';
import { parseJsonArray } from '../db';

type Row = Record<string, unknown>;

export function mapAuthUser(row: Row): AuthUser {
  return {
    id: String(row.id),
    countryCode: String(row.country_code),
    phone: String(row.phone),
    email: row.email ? String(row.email) : null,
    fullName: row.full_name ? String(row.full_name) : null,
    role: row.role as UserRole,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    isVerified: Boolean(row.is_verified),
    isActive: Boolean(row.is_active),
  };
}

export function mapUserProfile(row: Row): UserProfile {
  return {
    ...mapAuthUser(row),
    referralCode: row.referral_code ? String(row.referral_code) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapUserAddress(row: Row): UserAddress {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    label: row.label as AddressLabel,
    customLabel: row.custom_label ? String(row.custom_label) : null,
    formattedAddress: String(row.formatted_address),
    landmark: row.landmark ? String(row.landmark) : null,
    lat: Number(row.lat),
    lng: Number(row.lng),
    city: row.city ? String(row.city) : null,
    postalCode: row.postal_code ? String(row.postal_code) : null,
    isDefault: Boolean(row.is_default),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapCityPricing(row: Row): CityPricing {
  return {
    id: String(row.id),
    city: String(row.city),
    serviceType: row.service_type as ServiceType,
    vehicleType: row.vehicle_type as VehicleType,
    currency: String(row.currency),
    baseFare: Number(row.base_fare),
    baseDistanceKm: Number(row.base_distance_km),
    perKmRate: Number(row.per_km_rate),
    perMinuteRate: Number(row.per_minute_rate),
    minimumFare: Number(row.minimum_fare),
    bookingFee: Number(row.booking_fee),
    cancellationFee: Number(row.cancellation_fee),
    surgeMultiplier: Number(row.surge_multiplier),
    nightSurchargeMultiplier: Number(row.night_surcharge_multiplier),
    nightStartHour: Number(row.night_start_hour),
    nightEndHour: Number(row.night_end_hour),
    taxRatePct: Number(row.tax_rate_pct),
    platformCommissionPct: Number(row.platform_commission_pct),
    isActive: Boolean(row.is_active),
  };
}

export function mapTruckVehicle(row: Row): TruckVehicle {
  return {
    id: String(row.id),
    vehicleType: row.vehicle_type as TruckVehicle['vehicleType'],
    displayName: String(row.display_name),
    capacityKg: Number(row.capacity_kg),
    volumeCft: row.volume_cft != null ? Number(row.volume_cft) : null,
    dimensionsFt: String(row.dimensions_ft),
    baseFare: Number(row.base_fare),
    perKmRate: Number(row.per_km_rate),
    perMinuteRate: Number(row.per_minute_rate),
    helperChargePerPerson: Number(row.helper_charge_per_person),
    maxHelpers: Number(row.max_helpers),
    imageUrl: row.image_url ? String(row.image_url) : null,
    description: row.description ? String(row.description) : null,
    isActive: Boolean(row.is_active),
  };
}

export function mapCoupon(row: Row): CouponRecord {
  return {
    id: String(row.id),
    code: String(row.code),
    title: String(row.title),
    description: row.description ? String(row.description) : null,
    discountType: row.discount_type as DiscountType,
    discountValue: Number(row.discount_value),
    maxDiscount: row.max_discount != null ? Number(row.max_discount) : null,
    minOrderAmount: Number(row.min_order_amount),
    serviceTypes: row.service_types
      ? parseJsonArray<ServiceType>(row.service_types)
      : null,
    city: row.city ? String(row.city) : null,
    usageLimit: row.usage_limit != null ? Number(row.usage_limit) : null,
    perUserLimit: Number(row.per_user_limit),
    usedCount: Number(row.used_count),
    validFrom: String(row.valid_from),
    validUntil: String(row.valid_until),
    isActive: Boolean(row.is_active),
  };
}

export function mapCaptainProfile(row: Row): CaptainProfile {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    vehicleType: row.vehicle_type as VehicleType,
    serviceTypes: parseJsonArray<ServiceType>(row.service_types, ['bike']),
    vehicleMake: row.vehicle_make ? String(row.vehicle_make) : null,
    vehicleModel: row.vehicle_model ? String(row.vehicle_model) : null,
    vehicleNumber: row.vehicle_number ? String(row.vehicle_number) : null,
    vehicleColor: row.vehicle_color ? String(row.vehicle_color) : null,
    licenseNumber: row.license_number ? String(row.license_number) : null,
    licenseExpiry: row.license_expiry ? String(row.license_expiry) : null,
    city: String(row.city),
    kycStatus: row.kyc_status as KycStatus,
    kycRejectionReason: row.kyc_rejection_reason ? String(row.kyc_rejection_reason) : null,
    isOnline: Boolean(row.is_online),
    isAvailable: Boolean(row.is_available),
    currentLat: row.current_lat != null ? Number(row.current_lat) : null,
    currentLng: row.current_lng != null ? Number(row.current_lng) : null,
    ratingAvg: Number(row.rating_avg),
    totalTrips: Number(row.total_trips),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapKycDoc(row: Row): CaptainKycDocument {
  return {
    id: String(row.id),
    captainId: String(row.captain_id),
    docType: row.doc_type as KycDocType,
    docNumber: row.doc_number ? String(row.doc_number) : null,
    fileKey: String(row.file_key),
    mimeType: String(row.mime_type),
    status: row.status as KycStatus,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapParcelDetails(
  row: Row,
  options: { redactOtps?: boolean } = {}
): ParcelDetailsRecord {
  const redact = options.redactOtps === true;
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    senderName: String(row.sender_name),
    senderPhone: String(row.sender_phone),
    recipientName: String(row.recipient_name),
    recipientPhone: String(row.recipient_phone),
    packageCategory: String(row.package_category),
    packageDescription: row.package_description ? String(row.package_description) : null,
    weightKg: Number(row.weight_kg),
    declaredValue: Number(row.declared_value),
    isFragile: Boolean(row.is_fragile),
    requiresSignature: Boolean(row.requires_signature),
    pickupOtp: redact ? '****' : String(row.pickup_otp),
    deliveryOtp: redact ? '****' : String(row.delivery_otp),
    pickupProofUrl: row.pickup_proof_url ? String(row.pickup_proof_url) : null,
    deliveryProofUrl: row.delivery_proof_url ? String(row.delivery_proof_url) : null,
    pickupVerifiedAt: row.pickup_verified_at ? String(row.pickup_verified_at) : null,
    deliveryVerifiedAt: row.delivery_verified_at ? String(row.delivery_verified_at) : null,
  };
}

export function mapTruckDetails(row: Row): TruckBookingDetails {
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    truckVehicleId: row.truck_vehicle_id ? String(row.truck_vehicle_id) : null,
    vehicleType: row.vehicle_type as VehicleType,
    cargoDescription: String(row.cargo_description),
    estimatedWeightKg: row.estimated_weight_kg != null ? Number(row.estimated_weight_kg) : null,
    helperCount: Number(row.helper_count),
    helperTotalCharge: Number(row.helper_total_charge),
    pickupFloor: Number(row.pickup_floor),
    dropFloor: Number(row.drop_floor),
    hasLiftPickup: Boolean(row.has_lift_pickup),
    hasLiftDrop: Boolean(row.has_lift_drop),
    loadingUnloadingNotes: row.loading_unloading_notes
      ? String(row.loading_unloading_notes)
      : null,
    cargoPhotoUrl: row.cargo_photo_url ? String(row.cargo_photo_url) : null,
  };
}

export function mapBooking(
  row: Row,
  parcelDetails?: ParcelDetailsRecord | null,
  truckDetails?: TruckBookingDetails | null,
  options: { redactOtps?: boolean } = {}
): BookingRecord {
  const redact = options.redactOtps === true;
  return {
    id: String(row.id),
    bookingCode: String(row.booking_code),
    customerId: String(row.customer_id),
    captainId: row.captain_id ? String(row.captain_id) : null,
    serviceType: row.service_type as ServiceType,
    vehicleType: row.vehicle_type as VehicleType,
    status: row.status as BookingStatus,
    city: String(row.city),
    pickupAddress: String(row.pickup_address),
    pickupLat: Number(row.pickup_lat),
    pickupLng: Number(row.pickup_lng),
    dropAddress: String(row.drop_address),
    dropLat: Number(row.drop_lat),
    dropLng: Number(row.drop_lng),
    estimatedDistanceKm: Number(row.estimated_distance_km),
    estimatedDurationMin: Number(row.estimated_duration_min),
    actualDistanceKm: row.actual_distance_km != null ? Number(row.actual_distance_km) : null,
    actualDurationMin: row.actual_duration_min != null ? Number(row.actual_duration_min) : null,
    estimatedFare: Number(row.estimated_fare),
    discountAmount: Number(row.discount_amount),
    taxAmount: Number(row.tax_amount),
    finalFare: row.final_fare != null ? Number(row.final_fare) : null,
    currency: String(row.currency),
    couponId: row.coupon_id ? String(row.coupon_id) : null,
    paymentMethod: row.payment_method as PaymentMethod,
    paymentStatus: row.payment_status as PaymentStatus,
    rideOtp: redact ? null : row.ride_otp ? String(row.ride_otp) : null,
    scheduledAt: row.scheduled_at ? String(row.scheduled_at) : null,
    assignedAt: row.assigned_at ? String(row.assigned_at) : null,
    arrivedAt: row.arrived_at ? String(row.arrived_at) : null,
    pickedUpAt: row.picked_up_at ? String(row.picked_up_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    cancelledAt: row.cancelled_at ? String(row.cancelled_at) : null,
    cancelledBy: row.cancelled_by ? (row.cancelled_by as CancelledBy) : null,
    cancellationReason: row.cancellation_reason ? String(row.cancellation_reason) : null,
    cancellationFee: Number(row.cancellation_fee),
    notes: row.notes ? String(row.notes) : null,
    ...(parcelDetails !== undefined ? { parcelDetails } : {}),
    ...(truckDetails !== undefined ? { truckDetails } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function hydrateBooking(
  db: DatabaseSync,
  bookingRow: Row,
  options: { viewerRole?: UserRole } = {}
): BookingRecord {
  const bookingId = String(bookingRow.id);
  const redactOtps = options.viewerRole === 'captain';
  let parcelDetails: ParcelDetailsRecord | null = null;
  let truckDetails: TruckBookingDetails | null = null;

  if (bookingRow.service_type === 'parcel') {
    const parcelRow = db
      .prepare('SELECT * FROM parcel_details WHERE booking_id = ?')
      .get(bookingId) as Row | undefined;
    if (parcelRow) {
      parcelDetails = mapParcelDetails(parcelRow, { redactOtps });
    }
  } else if (bookingRow.service_type === 'truck') {
    const truckRow = db
      .prepare('SELECT * FROM truck_bookings WHERE booking_id = ?')
      .get(bookingId) as Row | undefined;
    if (truckRow) {
      truckDetails = mapTruckDetails(truckRow);
    }
  }

  return mapBooking(bookingRow, parcelDetails, truckDetails, { redactOtps });
}

export function mapPayment(row: Row): PaymentRecord {
  return {
    id: String(row.id),
    bookingId: row.booking_id ? String(row.booking_id) : null,
    userId: String(row.user_id),
    amount: Number(row.amount),
    currency: String(row.currency),
    method: row.method as PaymentMethod,
    status: row.status as PaymentStatus,
    gatewayProvider: String(row.gateway_provider),
    gatewayOrderId: row.gateway_order_id ? String(row.gateway_order_id) : null,
    gatewayPaymentId: row.gateway_payment_id ? String(row.gateway_payment_id) : null,
    refundAmount: Number(row.refund_amount),
    refundReason: row.refund_reason ? String(row.refund_reason) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapWallet(row: Row): WalletRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    balance: Number(row.balance),
    lockedBalance: Number(row.locked_balance),
    currency: String(row.currency),
    isFrozen: Boolean(row.is_frozen),
    updatedAt: String(row.updated_at),
  };
}

export function mapWalletTransaction(row: Row): WalletTransactionRecord {
  return {
    id: String(row.id),
    walletId: String(row.wallet_id),
    bookingId: row.booking_id ? String(row.booking_id) : null,
    paymentId: row.payment_id ? String(row.payment_id) : null,
    txType: row.tx_type as WalletTxType,
    category: row.category as WalletTxCategory,
    amount: Number(row.amount),
    balanceBefore: Number(row.balance_before),
    balanceAfter: Number(row.balance_after),
    status: row.status as WalletTransactionRecord['status'],
    referenceId: row.reference_id ? String(row.reference_id) : null,
    description: row.description ? String(row.description) : null,
    createdAt: String(row.created_at),
  };
}

export function mapRating(row: Row): RatingRecord {
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    raterId: String(row.rater_id),
    rateeId: String(row.ratee_id),
    raterRole: row.rater_role as 'customer' | 'captain',
    score: Number(row.score),
    tags: parseJsonArray<string>(row.tags),
    comment: row.comment ? String(row.comment) : null,
    createdAt: String(row.created_at),
  };
}

export function mapSupportTicket(row: Row): SupportTicketRecord {
  return {
    id: String(row.id),
    ticketCode: String(row.ticket_code),
    userId: String(row.user_id),
    bookingId: row.booking_id ? String(row.booking_id) : null,
    assignedAdminId: row.assigned_admin_id ? String(row.assigned_admin_id) : null,
    category: row.category as TicketCategory,
    priority: row.priority as TicketPriority,
    status: row.status as TicketStatus,
    subject: String(row.subject),
    description: String(row.description),
    resolutionNotes: row.resolution_notes ? String(row.resolution_notes) : null,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
