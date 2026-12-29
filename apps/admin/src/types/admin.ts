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
