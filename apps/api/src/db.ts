import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  country_code TEXT NOT NULL DEFAULT '+91',
  phone TEXT NOT NULL,
  email TEXT UNIQUE,
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer', 'captain', 'admin', 'super_admin')),
  avatar_url TEXT,
  fcm_token TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_verified INTEGER NOT NULL DEFAULT 0,
  referral_code TEXT UNIQUE,
  referred_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (country_code, phone)
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_country_phone ON users(country_code, phone);

CREATE TABLE IF NOT EXISTS user_addresses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'other'
    CHECK (label IN ('home', 'work', 'other')),
  custom_label TEXT,
  formatted_address TEXT NOT NULL,
  landmark TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  city TEXT,
  postal_code TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_addresses_user_id ON user_addresses(user_id);

CREATE TABLE IF NOT EXISTS captains (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type TEXT NOT NULL
    CHECK (vehicle_type IN (
      'bike_standard', 'bike_ev', 'auto_standard',
      'cab_mini', 'cab_sedan', 'cab_suv',
      'parcel_2w', 'parcel_3w',
      'truck_tata_ace', 'truck_8ft', 'truck_14ft', 'truck_17ft'
    )),
  service_types TEXT NOT NULL DEFAULT '["bike"]',
  vehicle_make TEXT,
  vehicle_model TEXT,
  vehicle_number TEXT UNIQUE,
  vehicle_color TEXT,
  license_number TEXT,
  license_expiry TEXT,
  city TEXT NOT NULL,
  kyc_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (kyc_status IN ('pending', 'under_review', 'approved', 'rejected', 'suspended')),
  kyc_rejection_reason TEXT,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  is_online INTEGER NOT NULL DEFAULT 0,
  is_available INTEGER NOT NULL DEFAULT 1,
  current_lat REAL,
  current_lng REAL,
  current_heading REAL,
  last_location_at TEXT,
  rating_avg REAL NOT NULL DEFAULT 5.00,
  total_trips INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_captains_city_online ON captains(city, is_online, is_available, kyc_status);
CREATE INDEX IF NOT EXISTS idx_captains_vehicle_type ON captains(vehicle_type);

CREATE TABLE IF NOT EXISTS captain_kyc_docs (
  id TEXT PRIMARY KEY,
  captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL
    CHECK (doc_type IN (
      'driving_license', 'vehicle_rc', 'insurance',
      'aadhaar_or_id', 'pan_card', 'profile_selfie',
      'vehicle_photo', 'permit'
    )),
  doc_number TEXT,
  file_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'under_review', 'approved', 'rejected', 'suspended')),
  reviewer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  rejection_reason TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (captain_id, doc_type)
);
CREATE INDEX IF NOT EXISTS idx_captain_kyc_docs_status ON captain_kyc_docs(status);

CREATE TABLE IF NOT EXISTS city_pricing (
  id TEXT PRIMARY KEY,
  city TEXT NOT NULL,
  service_type TEXT NOT NULL
    CHECK (service_type IN ('bike', 'auto', 'cab', 'parcel', 'truck')),
  vehicle_type TEXT NOT NULL
    CHECK (vehicle_type IN (
      'bike_standard', 'bike_ev', 'auto_standard',
      'cab_mini', 'cab_sedan', 'cab_suv',
      'parcel_2w', 'parcel_3w',
      'truck_tata_ace', 'truck_8ft', 'truck_14ft', 'truck_17ft'
    )),
  currency TEXT NOT NULL DEFAULT 'INR',
  base_fare REAL NOT NULL CHECK (base_fare >= 0),
  base_distance_km REAL NOT NULL DEFAULT 2.00 CHECK (base_distance_km >= 0),
  per_km_rate REAL NOT NULL CHECK (per_km_rate >= 0),
  per_minute_rate REAL NOT NULL DEFAULT 0 CHECK (per_minute_rate >= 0),
  minimum_fare REAL NOT NULL CHECK (minimum_fare >= 0),
  booking_fee REAL NOT NULL DEFAULT 0 CHECK (booking_fee >= 0),
  cancellation_fee REAL NOT NULL DEFAULT 0 CHECK (cancellation_fee >= 0),
  surge_multiplier REAL NOT NULL DEFAULT 1.00 CHECK (surge_multiplier >= 1.00),
  night_surcharge_multiplier REAL NOT NULL DEFAULT 1.00 CHECK (night_surcharge_multiplier >= 1.00),
  night_start_hour INTEGER NOT NULL DEFAULT 23 CHECK (night_start_hour BETWEEN 0 AND 23),
  night_end_hour INTEGER NOT NULL DEFAULT 5 CHECK (night_end_hour BETWEEN 0 AND 23),
  tax_rate_pct REAL NOT NULL DEFAULT 5.00 CHECK (tax_rate_pct >= 0),
  platform_commission_pct REAL NOT NULL DEFAULT 15.00 CHECK (platform_commission_pct BETWEEN 0 AND 100),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (city, service_type, vehicle_type)
);
CREATE INDEX IF NOT EXISTS idx_city_pricing_lookup ON city_pricing(city, service_type, is_active);

CREATE TABLE IF NOT EXISTS truck_vehicles (
  id TEXT PRIMARY KEY,
  vehicle_type TEXT NOT NULL UNIQUE
    CHECK (vehicle_type IN ('truck_tata_ace', 'truck_8ft', 'truck_14ft', 'truck_17ft')),
  display_name TEXT NOT NULL,
  capacity_kg INTEGER NOT NULL CHECK (capacity_kg > 0),
  volume_cft REAL,
  dimensions_ft TEXT NOT NULL,
  base_fare REAL NOT NULL CHECK (base_fare >= 0),
  per_km_rate REAL NOT NULL CHECK (per_km_rate >= 0),
  per_minute_rate REAL NOT NULL DEFAULT 0 CHECK (per_minute_rate >= 0),
  helper_charge_per_person REAL NOT NULL DEFAULT 0 CHECK (helper_charge_per_person >= 0),
  max_helpers INTEGER NOT NULL DEFAULT 4 CHECK (max_helpers >= 0),
  image_url TEXT,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('flat', 'percentage')),
  discount_value REAL NOT NULL CHECK (discount_value > 0),
  max_discount REAL,
  min_order_amount REAL NOT NULL DEFAULT 0,
  service_types TEXT,
  city TEXT,
  usage_limit INTEGER,
  per_user_limit INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coupons_active_window ON coupons(code, is_active, valid_from, valid_until);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  booking_code TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  captain_id TEXT REFERENCES captains(id) ON DELETE SET NULL,
  service_type TEXT NOT NULL
    CHECK (service_type IN ('bike', 'auto', 'cab', 'parcel', 'truck')),
  vehicle_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'searching'
    CHECK (status IN (
      'searching', 'assigned', 'arriving',
      'picked_up', 'in_transit', 'completed', 'cancelled'
    )),
  city TEXT NOT NULL,
  pickup_address TEXT NOT NULL,
  pickup_lat REAL NOT NULL,
  pickup_lng REAL NOT NULL,
  drop_address TEXT NOT NULL,
  drop_lat REAL NOT NULL,
  drop_lng REAL NOT NULL,
  estimated_distance_km REAL NOT NULL,
  estimated_duration_min INTEGER NOT NULL,
  actual_distance_km REAL,
  actual_duration_min INTEGER,
  estimated_fare REAL NOT NULL,
  discount_amount REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  final_fare REAL,
  currency TEXT NOT NULL DEFAULT 'INR',
  coupon_id TEXT REFERENCES coupons(id) ON DELETE SET NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'wallet', 'upi', 'card', 'netbanking')),
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded')),
  ride_otp TEXT,
  ride_otp_attempts INTEGER NOT NULL DEFAULT 0,
  scheduled_at TEXT,
  assigned_at TEXT,
  arrived_at TEXT,
  picked_up_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  cancelled_by TEXT CHECK (cancelled_by IN ('customer', 'captain', 'admin', 'system')),
  cancellation_reason TEXT,
  cancellation_fee REAL NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_captain ON bookings(captain_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_status_city ON bookings(status, city, created_at DESC);

CREATE TABLE IF NOT EXISTS parcel_details (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  sender_name TEXT NOT NULL,
  sender_phone TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  package_category TEXT NOT NULL,
  package_description TEXT,
  weight_kg REAL NOT NULL CHECK (weight_kg > 0),
  declared_value REAL NOT NULL DEFAULT 0,
  is_fragile INTEGER NOT NULL DEFAULT 0,
  requires_signature INTEGER NOT NULL DEFAULT 0,
  pickup_otp TEXT NOT NULL,
  pickup_otp_attempts INTEGER NOT NULL DEFAULT 0,
  delivery_otp TEXT NOT NULL,
  delivery_otp_attempts INTEGER NOT NULL DEFAULT 0,
  pickup_proof_url TEXT,
  delivery_proof_url TEXT,
  pickup_verified_at TEXT,
  delivery_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS truck_bookings (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  truck_vehicle_id TEXT REFERENCES truck_vehicles(id) ON DELETE SET NULL,
  vehicle_type TEXT NOT NULL,
  cargo_description TEXT NOT NULL,
  estimated_weight_kg REAL,
  helper_count INTEGER NOT NULL DEFAULT 0 CHECK (helper_count >= 0),
  helper_total_charge REAL NOT NULL DEFAULT 0,
  pickup_floor INTEGER NOT NULL DEFAULT 0,
  drop_floor INTEGER NOT NULL DEFAULT 0,
  has_lift_pickup INTEGER NOT NULL DEFAULT 0,
  has_lift_drop INTEGER NOT NULL DEFAULT 0,
  loading_unloading_notes TEXT,
  cargo_photo_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount REAL NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  method TEXT NOT NULL
    CHECK (method IN ('cash', 'wallet', 'upi', 'card', 'netbanking')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded')),
  gateway_provider TEXT NOT NULL DEFAULT 'internal',
  gateway_order_id TEXT,
  gateway_payment_id TEXT,
  gateway_signature TEXT,
  refund_amount REAL NOT NULL DEFAULT 0,
  refund_reason TEXT,
  refunded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  refunded_at TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_gateway_order ON payments(gateway_order_id);

CREATE TABLE IF NOT EXISTS wallets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  balance REAL NOT NULL DEFAULT 0 CHECK (balance >= 0),
  locked_balance REAL NOT NULL DEFAULT 0 CHECK (locked_balance >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  is_frozen INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id TEXT PRIMARY KEY,
  wallet_id TEXT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('credit', 'debit', 'hold', 'release')),
  category TEXT NOT NULL
    CHECK (category IN (
      'topup', 'trip_earning', 'trip_payment',
      'commission', 'withdrawal', 'refund', 'bonus', 'penalty'
    )),
  amount REAL NOT NULL CHECK (amount > 0),
  balance_before REAL NOT NULL,
  balance_after REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'completed', 'failed', 'reversed')),
  reference_id TEXT,
  description TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet_created ON wallet_transactions(wallet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ratings (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  rater_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ratee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rater_role TEXT NOT NULL CHECK (rater_role IN ('customer', 'captain')),
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  tags TEXT NOT NULL DEFAULT '[]',
  comment TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (booking_id, rater_id)
);
CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON ratings(ratee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  ticket_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  assigned_admin_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  category TEXT NOT NULL
    CHECK (category IN (
      'fare_dispute', 'captain_behavior', 'customer_behavior',
      'lost_item', 'parcel_damage', 'payment_issue',
      'kyc_help', 'app_bug', 'other'
    )),
  priority TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'waiting_user', 'resolved', 'closed')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  resolution_notes TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS location_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id TEXT REFERENCES bookings(id) ON DELETE CASCADE,
  captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  heading REAL,
  speed_kmh REAL,
  accuracy_m REAL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_location_history_booking_time ON location_history(booking_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_location_history_captain_time ON location_history(captain_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('push', 'sms', 'in_app', 'email')),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  is_read INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY,
  country_code TEXT NOT NULL DEFAULT '+91',
  phone TEXT NOT NULL,
  role TEXT,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otp_codes_phone_created ON otp_codes(country_code, phone, created_at DESC);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  device_id TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  replaced_by_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);

CREATE TABLE IF NOT EXISTS city_zones (
  id TEXT PRIMARY KEY,
  city TEXT NOT NULL UNIQUE,
  center_lat REAL NOT NULL,
  center_lng REAL NOT NULL,
  service_radius_km REAL NOT NULL DEFAULT 15,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_locked INTEGER NOT NULL DEFAULT 0,
  lock_exclusive INTEGER NOT NULL DEFAULT 0,
  city_head_name TEXT,
  city_head_phone TEXT,
  city_head_email TEXT,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_city_zones_active ON city_zones(is_active, lock_exclusive);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  admin_email TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  city TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON admin_audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS sticker_ads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  badge_text TEXT NOT NULL DEFAULT 'PROMO',
  promo_code TEXT,
  target_audience TEXT NOT NULL DEFAULT 'all'
    CHECK (target_audience IN ('customer', 'captain', 'all')),
  city TEXT,
  bg_color TEXT NOT NULL DEFAULT '#1E3A8A',
  text_color TEXT NOT NULL DEFAULT '#FFFFFF',
  image_url TEXT,
  cta_label TEXT,
  cta_url TEXT,
  priority INTEGER NOT NULL DEFAULT 10,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sticker_ads_active ON sticker_ads(is_active, target_audience, priority DESC);
`;

function initSchemaAndPragmas(db: DatabaseSync, isFileDb: boolean): DatabaseSync {
  if (isFileDb) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA mmap_size = 67108864;');
  }
  db.exec('PRAGMA cache_size = -16000;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA_SQL);
  try {
    db.exec('ALTER TABLE captains ADD COLUMN cash_in_hand REAL NOT NULL DEFAULT 0;');
  } catch {
    // Column already exists
  }
  return db;
}

export function createDatabase(dbPath?: string): DatabaseSync {
  const target = dbPath ?? process.env.SQLITE_DB_PATH ?? './data/ekride.sqlite';
  if (target !== ':memory:') {
    const resolved = path.resolve(target);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const db = new DatabaseSync(resolved, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });
    return initSchemaAndPragmas(db, true);
  }

  const db = new DatabaseSync(':memory:', {
    enableForeignKeyConstraints: true,
    timeout: 5000,
  });
  return initSchemaAndPragmas(db, false);
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) {
    return fn();
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function parseJsonArray<T>(raw: unknown, fallback: T[] = []): T[] {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}
