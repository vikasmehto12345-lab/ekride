import type {
  AdminDashboardMetrics,
  BookingRecord,
  CaptainKycDocument,
  CaptainProfile,
  CityPricing,
  CouponRecord,
  PaymentRecord,
  SupportTicketRecord,
} from '@ekride/shared';

export interface AdminBookingItem extends BookingRecord {
  customerName: string | null;
  customerPhone: string | null;
  captainName: string | null;
  captainPhone: string | null;
  captainVehicleNumber: string | null;
}

export interface AdminCaptainItem extends CaptainProfile {
  fullName: string | null;
  phone: string;
  countryCode: string;
  email: string | null;
  kycDocs: CaptainKycDocument[];
}

export interface AdminPaymentItem extends PaymentRecord {
  bookingCode: string | null;
  userName: string | null;
  userPhone: string | null;
}

export interface AdminTicketItem extends SupportTicketRecord {
  userName: string | null;
  userPhone: string | null;
  bookingCode: string | null;
}

export interface AdminDashboardPayload {
  metrics: AdminDashboardMetrics;
  recentBookings: AdminBookingItem[];
  captains: AdminCaptainItem[];
  pendingCaptains: AdminCaptainItem[];
  coupons: CouponRecord[];
  payments: AdminPaymentItem[];
  tickets: AdminTicketItem[];
}

export interface CityPricingPayload {
  city: string;
  pricing: CityPricing[];
}

export interface BookingDetailPayload extends BookingRecord {
  captain: {
    id: string;
    userId: string;
    fullName: string | null;
    phone: string;
    countryCode: string;
    vehicleType: string;
    vehicleMake: string | null;
    vehicleModel: string | null;
    vehicleNumber: string | null;
    vehicleColor: string | null;
    currentLat: number | null;
    currentLng: number | null;
    ratingAvg: number;
  } | null;
  customer: {
    id: string;
    fullName: string | null;
    phone: string;
    countryCode: string;
  } | null;
}
export interface CityZoneItem {
  id: string;
  city: string;
  centerLat: number;
  centerLng: number;
  serviceRadiusKm: number;
  isActive: boolean;
  isLocked: boolean;
  lockExclusive: boolean;
  cityHeadName: string | null;
  cityHeadPhone: string | null;
  cityHeadEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAuditLogItem {
  id: string;
  adminId: string;
  adminEmail: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  city: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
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
  priority: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCaptainItem {
  cashInHand?: number;
  docsCompleted?: boolean;
}

export interface AdminDashboardPayload {
  activeCityFilter?: string;
  cities?: string[];
  cityZones?: CityZoneItem[];
  auditLogs?: AdminAuditLogItem[];
  stickerAds?: StickerAdItem[];
}

