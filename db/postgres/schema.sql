-- ============================================================================
-- Ekride PostgreSQL Authoritative Schema
-- Target: PostgreSQL 15+
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code VARCHAR(8) NOT NULL DEFAULT '+91',
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(255) UNIQUE,
  full_name VARCHAR(120),
  role VARCHAR(20) NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer', 'captain', 'admin', 'super_admin')),
  avatar_url TEXT,
  fcm_token TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  referral_code VARCHAR(24) UNIQUE,
  referred_by UUID REFERENCES users(id) ON DELETE SET NULL,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (country_code, phone)
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(country_code, phone);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS user_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label VARCHAR(20) NOT NULL DEFAULT 'other'
    CHECK (label IN ('home', 'work', 'other')),
  custom_label VARCHAR(80),
  formatted_address TEXT NOT NULL,
  landmark VARCHAR(160),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  city VARCHAR(80),
  postal_code VARCHAR(20),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_addresses_user_id ON user_addresses(user_id);

CREATE TRIGGER trg_user_addresses_updated_at
  BEFORE UPDATE ON user_addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS captains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type VARCHAR(32) NOT NULL
    CHECK (vehicle_type IN (
      'bike_standard', 'bike_ev', 'auto_standard',
      'cab_mini', 'cab_sedan', 'cab_suv',
      'parcel_2w', 'parcel_3w',
      'truck_tata_ace', 'truck_8ft', 'truck_14ft', 'truck_17ft'
    )),
  service_types TEXT[] NOT NULL DEFAULT ARRAY['bike']::TEXT[],
  vehicle_make VARCHAR(60),
  vehicle_model VARCHAR(60),
  vehicle_number VARCHAR(32) UNIQUE,
  vehicle_color VARCHAR(32),
  license_number VARCHAR(64),
  license_expiry DATE,
  city VARCHAR(80) NOT NULL,
  kyc_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (kyc_status IN ('pending', 'under_review', 'approved', 'rejected', 'suspended')),
  kyc_rejection_reason TEXT,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  current_lat DOUBLE PRECISION,
  current_lng DOUBLE PRECISION,
  current_heading DOUBLE PRECISION,
  last_location_at TIMESTAMPTZ,
  rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 5.00,
  total_trips INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_captains_city_online ON captains(city, is_online, is_available, kyc_status);
CREATE INDEX IF NOT EXISTS idx_captains_vehicle_type ON captains(vehicle_type);

CREATE TRIGGER trg_captains_updated_at
  BEFORE UPDATE ON captains
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS captain_kyc_docs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  captain_id UUID NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
  doc_type VARCHAR(40) NOT NULL
    CHECK (doc_type IN (
      'driving_license', 'vehicle_rc', 'insurance',
      'aadhaar_or_id', 'pan_card', 'profile_selfie',
      'vehicle_photo', 'permit'
    )),
  doc_number VARCHAR(80),
  file_key TEXT NOT NULL,
  mime_type VARCHAR(80) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'under_review', 'approved', 'rejected', 'suspended')),
  reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  rejection_reason TEXT,
  expires_at DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (captain_id, doc_type)
);

CREATE INDEX IF NOT EXISTS idx_captain_kyc_docs_status ON captain_kyc_docs(status);

CREATE TRIGGER trg_captain_kyc_docs_updated_at
  BEFORE UPDATE ON captain_kyc_docs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS city_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city VARCHAR(80) NOT NULL,
  service_type VARCHAR(20) NOT NULL
    CHECK (service_type IN ('bike', 'auto', 'cab', 'parcel', 'truck')),
  vehicle_type VARCHAR(32) NOT NULL
    CHECK (vehicle_type IN (
      'bike_standard', 'bike_ev', 'auto_standard',
      'cab_mini', 'cab_sedan', 'cab_suv',
      'parcel_2w', 'parcel_3w',
      'truck_tata_ace', 'truck_8ft', 'truck_14ft', 'truck_17ft'
    )),
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  base_fare NUMERIC(10, 2) NOT NULL CHECK (base_fare >= 0),
  base_distance_km NUMERIC(6, 2) NOT NULL DEFAULT 2.00 CHECK (base_distance_km >= 0),
  per_km_rate NUMERIC(10, 2) NOT NULL CHECK (per_km_rate >= 0),
  per_minute_rate NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (per_minute_rate >= 0),
  minimum_fare NUMERIC(10, 2) NOT NULL CHECK (minimum_fare >= 0),
  booking_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (booking_fee >= 0),
  cancellation_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cancellation_fee >= 0),
  surge_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.00 CHECK (surge_multiplier >= 1.00),
  night_surcharge_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.00 CHECK (night_surcharge_multiplier >= 1.00),
  night_start_hour SMALLINT NOT NULL DEFAULT 23 CHECK (night_start_hour BETWEEN 0 AND 23),
  night_end_hour SMALLINT NOT NULL DEFAULT 5 CHECK (night_end_hour BETWEEN 0 AND 23),
  tax_rate_pct NUMERIC(5, 2) NOT NULL DEFAULT 5.00 CHECK (tax_rate_pct >= 0),
  platform_commission_pct NUMERIC(5, 2) NOT NULL DEFAULT 15.00 CHECK (platform_commission_pct BETWEEN 0 AND 100),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (city, service_type, vehicle_type)
);

CREATE INDEX IF NOT EXISTS idx_city_pricing_lookup ON city_pricing(city, service_type, is_active);

CREATE TRIGGER trg_city_pricing_updated_at
  BEFORE UPDATE ON city_pricing
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS truck_vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_type VARCHAR(32) NOT NULL UNIQUE
    CHECK (vehicle_type IN ('truck_tata_ace', 'truck_8ft', 'truck_14ft', 'truck_17ft')),
  display_name VARCHAR(80) NOT NULL,
  capacity_kg INTEGER NOT NULL CHECK (capacity_kg > 0),
  volume_cft NUMERIC(8, 2),
  dimensions_ft VARCHAR(40) NOT NULL,
  base_fare NUMERIC(10, 2) NOT NULL CHECK (base_fare >= 0),
  per_km_rate NUMERIC(10, 2) NOT NULL CHECK (per_km_rate >= 0),
  per_minute_rate NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (per_minute_rate >= 0),
  helper_charge_per_person NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (helper_charge_per_person >= 0),
  max_helpers SMALLINT NOT NULL DEFAULT 4 CHECK (max_helpers >= 0),
  image_url TEXT,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_truck_vehicles_updated_at
  BEFORE UPDATE ON truck_vehicles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  title VARCHAR(120) NOT NULL,
  description TEXT,
  discount_type VARCHAR(20) NOT NULL CHECK (discount_type IN ('flat', 'percentage')),
  discount_value NUMERIC(10, 2) NOT NULL CHECK (discount_value > 0),
  max_discount NUMERIC(10, 2),
  min_order_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  service_types TEXT[],
  city VARCHAR(80),
  usage_limit INTEGER,
  per_user_limit INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupons_active_window ON coupons(code, is_active, valid_from, valid_until);

CREATE TRIGGER trg_coupons_updated_at
  BEFORE UPDATE ON coupons
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code VARCHAR(24) NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  captain_id UUID REFERENCES captains(id) ON DELETE SET NULL,
  service_type VARCHAR(20) NOT NULL
    CHECK (service_type IN ('bike', 'auto', 'cab', 'parcel', 'truck')),
  vehicle_type VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'searching'
    CHECK (status IN (
      'searching', 'assigned', 'arriving',
      'picked_up', 'in_transit', 'completed', 'cancelled'
    )),
  city VARCHAR(80) NOT NULL,
  pickup_address TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION NOT NULL,
  pickup_lng DOUBLE PRECISION NOT NULL,
  drop_address TEXT NOT NULL,
  drop_lat DOUBLE PRECISION NOT NULL,
  drop_lng DOUBLE PRECISION NOT NULL,
  estimated_distance_km NUMERIC(8, 2) NOT NULL,
  estimated_duration_min INTEGER NOT NULL,
  actual_distance_km NUMERIC(8, 2),
  actual_duration_min INTEGER,
  estimated_fare NUMERIC(10, 2) NOT NULL,
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  final_fare NUMERIC(10, 2),
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  coupon_id UUID REFERENCES coupons(id) ON DELETE SET NULL,
  payment_method VARCHAR(24) NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'wallet', 'upi', 'card', 'netbanking')),
  payment_status VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded')),
  ride_otp VARCHAR(6),
  scheduled_at TIMESTAMPTZ,
  assigned_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancelled_by VARCHAR(20) CHECK (cancelled_by IN ('customer', 'captain', 'admin', 'system')),
  cancellation_reason TEXT,
  cancellation_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_captain ON bookings(captain_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_status_city ON bookings(status, city, created_at DESC);

CREATE TRIGGER trg_bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS parcel_details (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  sender_name VARCHAR(120) NOT NULL,
  sender_phone VARCHAR(20) NOT NULL,
  recipient_name VARCHAR(120) NOT NULL,
  recipient_phone VARCHAR(20) NOT NULL,
  package_category VARCHAR(60) NOT NULL,
  package_description TEXT,
  weight_kg NUMERIC(6, 2) NOT NULL CHECK (weight_kg > 0),
  declared_value NUMERIC(10, 2) NOT NULL DEFAULT 0,
  is_fragile BOOLEAN NOT NULL DEFAULT FALSE,
  requires_signature BOOLEAN NOT NULL DEFAULT FALSE,
  pickup_otp VARCHAR(6) NOT NULL,
  delivery_otp VARCHAR(6) NOT NULL,
  pickup_proof_url TEXT,
  delivery_proof_url TEXT,
  pickup_verified_at TIMESTAMPTZ,
  delivery_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_parcel_details_updated_at
  BEFORE UPDATE ON parcel_details
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS truck_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  truck_vehicle_id UUID REFERENCES truck_vehicles(id) ON DELETE SET NULL,
  vehicle_type VARCHAR(32) NOT NULL,
  cargo_description TEXT NOT NULL,
  estimated_weight_kg NUMERIC(8, 2),
  helper_count SMALLINT NOT NULL DEFAULT 0 CHECK (helper_count >= 0),
  helper_total_charge NUMERIC(10, 2) NOT NULL DEFAULT 0,
  pickup_floor SMALLINT NOT NULL DEFAULT 0,
  drop_floor SMALLINT NOT NULL DEFAULT 0,
  has_lift_pickup BOOLEAN NOT NULL DEFAULT FALSE,
  has_lift_drop BOOLEAN NOT NULL DEFAULT FALSE,
  loading_unloading_notes TEXT,
  cargo_photo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_truck_bookings_updated_at
  BEFORE UPDATE ON truck_bookings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  method VARCHAR(24) NOT NULL
    CHECK (method IN ('cash', 'wallet', 'upi', 'card', 'netbanking')),
  status VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded')),
  gateway_provider VARCHAR(30) NOT NULL DEFAULT 'internal',
  gateway_order_id VARCHAR(120),
  gateway_payment_id VARCHAR(120),
  gateway_signature VARCHAR(255),
  refund_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  refund_reason TEXT,
  refunded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  refunded_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_gateway_order ON payments(gateway_order_id);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  balance NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  locked_balance NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (locked_balance >= 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_wallets_updated_at
  BEFORE UPDATE ON wallets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  tx_type VARCHAR(20) NOT NULL CHECK (tx_type IN ('credit', 'debit', 'hold', 'release')),
  category VARCHAR(40) NOT NULL
    CHECK (category IN (
      'topup', 'trip_earning', 'trip_payment',
      'commission', 'withdrawal', 'refund', 'bonus', 'penalty'
    )),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  balance_before NUMERIC(12, 2) NOT NULL,
  balance_after NUMERIC(12, 2) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'completed', 'failed', 'reversed')),
  reference_id VARCHAR(120),
  description TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet_created ON wallet_transactions(wallet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  rater_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ratee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rater_role VARCHAR(20) NOT NULL CHECK (rater_role IN ('customer', 'captain')),
  score SMALLINT NOT NULL CHECK (score BETWEEN 1 AND 5),
  tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, rater_id)
);

CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON ratings(ratee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_code VARCHAR(24) NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  assigned_admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  category VARCHAR(40) NOT NULL
    CHECK (category IN (
      'fare_dispute', 'captain_behavior', 'customer_behavior',
      'lost_item', 'parcel_damage', 'payment_issue',
      'kyc_help', 'app_bug', 'other'
    )),
  priority VARCHAR(20) NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status VARCHAR(24) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'waiting_user', 'resolved', 'closed')),
  subject VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  resolution_notes TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, created_at DESC);

CREATE TRIGGER trg_support_tickets_updated_at
  BEFORE UPDATE ON support_tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS location_history (
  id BIGSERIAL PRIMARY KEY,
  booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
  captain_id UUID NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  heading DOUBLE PRECISION,
  speed_kmh DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_location_history_booking_time ON location_history(booking_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_location_history_captain_time ON location_history(captain_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('push', 'sms', 'in_app', 'email')),
  type VARCHAR(60) NOT NULL,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  sent_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read, created_at DESC);
