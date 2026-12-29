import type { DatabaseSync } from 'node:sqlite';
import type { ServiceType, VehicleType } from '@ekride/shared';
import { nowIso, withTransaction } from './db';

export const SEED_IDS = {
  ADMIN_USER: '00000000-0000-4000-8000-000000000001',
  CUSTOMER_USER: '00000000-0000-4000-8000-000000000002',
  CAPTAIN1_USER: '00000000-0000-4000-8000-000000000003',
  CAPTAIN2_USER: '00000000-0000-4000-8000-000000000004',
  CAPTAIN3_USER: '00000000-0000-4000-8000-000000000005',

  CAPTAIN1_PROFILE: '00000000-0000-4000-8100-000000000001',
  CAPTAIN2_PROFILE: '00000000-0000-4000-8100-000000000002',
  CAPTAIN3_PROFILE: '00000000-0000-4000-8100-000000000003',

  CUSTOMER_WALLET: '00000000-0000-4000-8200-000000000001',
  CAPTAIN1_WALLET: '00000000-0000-4000-8200-000000000002',
  CAPTAIN2_WALLET: '00000000-0000-4000-8200-000000000003',

  COUPON_EKRIDE50: '00000000-0000-4000-8300-000000000001',

  BOOKING_COMPLETED: '00000000-0000-4000-8400-000000000001',
  BOOKING_ACTIVE: '00000000-0000-4000-8400-000000000002',

  PAYMENT_COMPLETED: '00000000-0000-4000-8500-000000000001',
  TICKET_SAMPLE: '00000000-0000-4000-8600-000000000001',
} as const;

interface PricingTemplate {
  serviceType: ServiceType;
  vehicleType: VehicleType;
  baseFare: number;
  baseDistanceKm: number;
  perKmRate: number;
  perMinuteRate: number;
  minimumFare: number;
  bookingFee: number;
  cancellationFee: number;
  surgeMultiplier: number;
  nightSurchargeMultiplier: number;
  taxRatePct: number;
  platformCommissionPct: number;
}

const PRICING_TEMPLATES: PricingTemplate[] = [
  {
    serviceType: 'bike',
    vehicleType: 'bike_standard',
    baseFare: 25,
    baseDistanceKm: 2,
    perKmRate: 9,
    perMinuteRate: 0.75,
    minimumFare: 25,
    bookingFee: 3,
    cancellationFee: 15,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.2,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
  {
    serviceType: 'bike',
    vehicleType: 'bike_ev',
    baseFare: 22,
    baseDistanceKm: 2,
    perKmRate: 8,
    perMinuteRate: 0.65,
    minimumFare: 22,
    bookingFee: 2,
    cancellationFee: 15,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.15,
    taxRatePct: 5,
    platformCommissionPct: 12,
  },
  {
    serviceType: 'auto',
    vehicleType: 'auto_standard',
    baseFare: 35,
    baseDistanceKm: 2,
    perKmRate: 14,
    perMinuteRate: 1.0,
    minimumFare: 35,
    bookingFee: 5,
    cancellationFee: 25,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.25,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
  {
    serviceType: 'cab',
    vehicleType: 'cab_mini',
    baseFare: 60,
    baseDistanceKm: 2,
    perKmRate: 16,
    perMinuteRate: 1.5,
    minimumFare: 75,
    bookingFee: 10,
    cancellationFee: 45,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.25,
    taxRatePct: 5,
    platformCommissionPct: 18,
  },
  {
    serviceType: 'cab',
    vehicleType: 'cab_sedan',
    baseFare: 85,
    baseDistanceKm: 2,
    perKmRate: 20,
    perMinuteRate: 2.0,
    minimumFare: 100,
    bookingFee: 12,
    cancellationFee: 60,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.25,
    taxRatePct: 5,
    platformCommissionPct: 18,
  },
  {
    serviceType: 'cab',
    vehicleType: 'cab_suv',
    baseFare: 120,
    baseDistanceKm: 2,
    perKmRate: 26,
    perMinuteRate: 2.5,
    minimumFare: 140,
    bookingFee: 15,
    cancellationFee: 75,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.25,
    taxRatePct: 5,
    platformCommissionPct: 20,
  },
  {
    serviceType: 'parcel',
    vehicleType: 'parcel_2w',
    baseFare: 35,
    baseDistanceKm: 2,
    perKmRate: 11,
    perMinuteRate: 0.5,
    minimumFare: 40,
    bookingFee: 5,
    cancellationFee: 20,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.15,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
  {
    serviceType: 'parcel',
    vehicleType: 'parcel_3w',
    baseFare: 65,
    baseDistanceKm: 2,
    perKmRate: 16,
    perMinuteRate: 0.75,
    minimumFare: 75,
    bookingFee: 8,
    cancellationFee: 35,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.15,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
  {
    serviceType: 'truck',
    vehicleType: 'truck_tata_ace',
    baseFare: 280,
    baseDistanceKm: 2,
    perKmRate: 22,
    perMinuteRate: 1.5,
    minimumFare: 300,
    bookingFee: 25,
    cancellationFee: 100,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.2,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
  {
    serviceType: 'truck',
    vehicleType: 'truck_8ft',
    baseFare: 420,
    baseDistanceKm: 2,
    perKmRate: 28,
    perMinuteRate: 2.0,
    minimumFare: 450,
    bookingFee: 35,
    cancellationFee: 150,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.2,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
  {
    serviceType: 'truck',
    vehicleType: 'truck_14ft',
    baseFare: 950,
    baseDistanceKm: 3,
    perKmRate: 45,
    perMinuteRate: 3.0,
    minimumFare: 1050,
    bookingFee: 50,
    cancellationFee: 250,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.2,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
  {
    serviceType: 'truck',
    vehicleType: 'truck_17ft',
    baseFare: 1350,
    baseDistanceKm: 3,
    perKmRate: 58,
    perMinuteRate: 4.0,
    minimumFare: 1500,
    bookingFee: 75,
    cancellationFee: 350,
    surgeMultiplier: 1.0,
    nightSurchargeMultiplier: 1.2,
    taxRatePct: 5,
    platformCommissionPct: 15,
  },
];

const CITIES: Array<{ name: string; multiplier: number }> = [
  { name: 'Bengaluru', multiplier: 1.0 },
  { name: 'Delhi', multiplier: 0.95 },
  { name: 'Mumbai', multiplier: 1.1 },
];

export function seedDatabase(db: DatabaseSync): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0) {
    return;
  }

  const now = nowIso();
  const validFrom = new Date(Date.now() - 86400_000).toISOString();
  const validUntil = new Date(Date.now() + 365 * 86400_000).toISOString();

  withTransaction(db, () => {
    const insertPricing = db.prepare(`
      INSERT OR IGNORE INTO city_pricing (
        id, city, service_type, vehicle_type, currency,
        base_fare, base_distance_km, per_km_rate, per_minute_rate, minimum_fare,
        booking_fee, cancellation_fee, surge_multiplier, night_surcharge_multiplier,
        night_start_hour, night_end_hour, tax_rate_pct, platform_commission_pct,
        is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?, ?, ?, 23, 5, ?, ?, 1, ?, ?)
    `);

    let pricingIdx = 1;
    for (const city of CITIES) {
      for (const tpl of PRICING_TEMPLATES) {
        const id = `00000000-0000-4000-8700-${String(pricingIdx++).padStart(12, '0')}`;
        insertPricing.run(
          id,
          city.name,
          tpl.serviceType,
          tpl.vehicleType,
          Math.round(tpl.baseFare * city.multiplier),
          tpl.baseDistanceKm,
          Math.round(tpl.perKmRate * city.multiplier),
          tpl.perMinuteRate,
          Math.round(tpl.minimumFare * city.multiplier),
          tpl.bookingFee,
          tpl.cancellationFee,
          tpl.surgeMultiplier,
          tpl.nightSurchargeMultiplier,
          tpl.taxRatePct,
          tpl.platformCommissionPct,
          now,
          now
        );
      }
    }

    const insertTruck = db.prepare(`
      INSERT OR IGNORE INTO truck_vehicles (
        id, vehicle_type, display_name, capacity_kg, volume_cft, dimensions_ft,
        base_fare, per_km_rate, per_minute_rate, helper_charge_per_person,
        max_helpers, image_url, description, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?)
    `);

    const trucks: Array<[string, string, string, number, number, string, number, number, number, number, number, string]> = [
      [
        '00000000-0000-4000-8800-000000000001',
        'truck_tata_ace',
        'Tata Ace (Mini Truck)',
        750,
        140,
        '7ft x 4.8ft x 4.8ft',
        280,
        22,
        1.5,
        250,
        2,
        'Compact mini-truck ideal for electronics, cartons, and 1BHK moves',
      ],
      [
        '00000000-0000-4000-8800-000000000002',
        'truck_8ft',
        'Pickup 8ft (Bolero)',
        1250,
        230,
        '8ft x 5ft x 5ft',
        420,
        28,
        2.0,
        300,
        3,
        'Versatile 8ft pickup for appliances, retail stock, and 2BHK shifting',
      ],
      [
        '00000000-0000-4000-8800-000000000003',
        'truck_14ft',
        '14ft Canter (Eicher)',
        3500,
        580,
        '14ft x 6.5ft x 6.5ft',
        950,
        45,
        3.0,
        400,
        4,
        'Commercial 14ft truck for warehouse pallets and full house relocation',
      ],
      [
        '00000000-0000-4000-8800-000000000004',
        'truck_17ft',
        '17ft Heavy Tempo',
        5000,
        750,
        '17ft x 7ft x 7ft',
        1350,
        58,
        4.0,
        450,
        4,
        'Heavy-duty 17ft closed/open body carrier for industrial B2B freight',
      ],
    ];

    for (const t of trucks) {
      insertTruck.run(...t, now, now);
    }

    const insertUser = db.prepare(`
      INSERT OR IGNORE INTO users (
        id, country_code, phone, email, full_name, role,
        is_active, is_verified, referral_code, created_at, updated_at
      ) VALUES (?, '+91', ?, ?, ?, ?, 1, 1, ?, ?, ?)
    `);

    insertUser.run(
      SEED_IDS.ADMIN_USER,
      '9000000001',
      'admin@ekride.in',
      'Ekride Super Admin',
      'super_admin',
      'EKRADMIN',
      now,
      now
    );
    insertUser.run(
      SEED_IDS.CUSTOMER_USER,
      '9876543210',
      'aarav@ekride.in',
      'Aarav Sharma',
      'customer',
      'AARAV100',
      now,
      now
    );
    insertUser.run(
      SEED_IDS.CAPTAIN1_USER,
      '9111111111',
      'rajesh.captain@ekride.in',
      'Rajesh Kumar',
      'captain',
      'CAPRAJ01',
      now,
      now
    );
    insertUser.run(
      SEED_IDS.CAPTAIN2_USER,
      '9222222222',
      'suresh.captain@ekride.in',
      'Suresh Gowda',
      'captain',
      'CAPSUR02',
      now,
      now
    );
    insertUser.run(
      SEED_IDS.CAPTAIN3_USER,
      '9333333333',
      'vikram.captain@ekride.in',
      'Vikram Patel',
      'captain',
      'CAPVIK03',
      now,
      now
    );

    const insertWallet = db.prepare(`
      INSERT OR IGNORE INTO wallets (id, user_id, balance, locked_balance, currency, is_frozen, created_at, updated_at)
      VALUES (?, ?, ?, 0, 'INR', 0, ?, ?)
    `);
    insertWallet.run(SEED_IDS.CUSTOMER_WALLET, SEED_IDS.CUSTOMER_USER, 1500, now, now);
    insertWallet.run(SEED_IDS.CAPTAIN1_WALLET, SEED_IDS.CAPTAIN1_USER, 2450, now, now);
    insertWallet.run(SEED_IDS.CAPTAIN2_WALLET, SEED_IDS.CAPTAIN2_USER, 1890, now, now);

    db.prepare(`
      INSERT OR IGNORE INTO wallet_transactions (
        id, wallet_id, tx_type, category, amount, balance_before, balance_after,
        status, reference_id, description, created_at
      ) VALUES (?, ?, 'credit', 'topup', 1500, 0, 1500, 'completed', 'SEED-TOPUP-01', 'Initial Ekride wallet balance', ?)
    `).run('00000000-0000-4000-8210-000000000001', SEED_IDS.CUSTOMER_WALLET, now);

    const insertCaptain = db.prepare(`
      INSERT OR IGNORE INTO captains (
        id, user_id, vehicle_type, service_types, vehicle_make, vehicle_model,
        vehicle_number, vehicle_color, license_number, license_expiry, city,
        kyc_status, approved_by, approved_at, is_online, is_available,
        current_lat, current_lng, current_heading, last_location_at,
        rating_avg, total_trips, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '2029-12-31', 'Bengaluru', ?, ?, ?, ?, ?, ?, ?, 90, ?, ?, ?, ?, ?)
    `);

    insertCaptain.run(
      SEED_IDS.CAPTAIN1_PROFILE,
      SEED_IDS.CAPTAIN1_USER,
      'bike_standard',
      JSON.stringify(['bike', 'parcel']),
      'Honda',
      'Activa 6G',
      'KA01EK1111',
      'Matte Grey',
      'KA0120200011111',
      'approved',
      SEED_IDS.ADMIN_USER,
      now,
      1,
      1,
      12.9716,
      77.5946,
      now,
      4.92,
      142,
      now,
      now
    );

    insertCaptain.run(
      SEED_IDS.CAPTAIN2_PROFILE,
      SEED_IDS.CAPTAIN2_USER,
      'auto_standard',
      JSON.stringify(['auto', 'cab', 'parcel', 'truck']),
      'Bajaj',
      'RE Compact',
      'KA02EK2222',
      'Yellow/Green',
      'KA0220190022222',
      'approved',
      SEED_IDS.ADMIN_USER,
      now,
      1,
      1,
      12.9784,
      77.6408,
      now,
      4.85,
      98,
      now,
      now
    );

    insertCaptain.run(
      SEED_IDS.CAPTAIN3_PROFILE,
      SEED_IDS.CAPTAIN3_USER,
      'cab_mini',
      JSON.stringify(['cab']),
      'Maruti Suzuki',
      'WagonR',
      'KA03EK3333',
      'White',
      'KA0320210033333',
      'pending',
      null,
      null,
      0,
      1,
      12.9352,
      77.6245,
      now,
      5.0,
      0,
      now,
      now
    );

    const insertDoc = db.prepare(`
      INSERT OR IGNORE INTO captain_kyc_docs (
        id, captain_id, doc_type, doc_number, file_key, mime_type,
        status, reviewer_id, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertDoc.run(
      '00000000-0000-4000-8110-000000000001',
      SEED_IDS.CAPTAIN1_PROFILE,
      'driving_license',
      'KA0120200011111',
      'kyc/cap1/dl.jpg',
      'image/jpeg',
      'approved',
      SEED_IDS.ADMIN_USER,
      '2029-12-31',
      now,
      now
    );
    insertDoc.run(
      '00000000-0000-4000-8110-000000000002',
      SEED_IDS.CAPTAIN1_PROFILE,
      'vehicle_rc',
      'KA01EK1111',
      'kyc/cap1/rc.jpg',
      'image/jpeg',
      'approved',
      SEED_IDS.ADMIN_USER,
      null,
      now,
      now
    );

    insertDoc.run(
      '00000000-0000-4000-8110-000000000003',
      SEED_IDS.CAPTAIN3_PROFILE,
      'driving_license',
      'KA0320210033333',
      'kyc/cap3/dl.jpg',
      'image/jpeg',
      'pending',
      null,
      '2029-12-31',
      now,
      now
    );
    insertDoc.run(
      '00000000-0000-4000-8110-000000000004',
      SEED_IDS.CAPTAIN3_PROFILE,
      'vehicle_rc',
      'KA03EK3333',
      'kyc/cap3/rc.jpg',
      'image/jpeg',
      'pending',
      null,
      null,
      now,
      now
    );
    insertDoc.run(
      '00000000-0000-4000-8110-000000000005',
      SEED_IDS.CAPTAIN3_PROFILE,
      'aadhaar_or_id',
      'XXXX-XXXX-3333',
      'kyc/cap3/aadhaar.jpg',
      'image/jpeg',
      'pending',
      null,
      null,
      now,
      now
    );
    insertDoc.run(
      '00000000-0000-4000-8110-000000000006',
      SEED_IDS.CAPTAIN3_PROFILE,
      'profile_selfie',
      null,
      'kyc/cap3/selfie.jpg',
      'image/jpeg',
      'pending',
      null,
      null,
      now,
      now
    );

    db.prepare(`
      INSERT OR IGNORE INTO coupons (
        id, code, title, description, discount_type, discount_value,
        max_discount, min_order_amount, service_types, city,
        usage_limit, per_user_limit, used_count, valid_from, valid_until,
        is_active, created_by, created_at, updated_at
      ) VALUES (?, 'EKRIDE50', 'Flat ₹50 Off', 'Save ₹50 on rides, parcels, or trucks above ₹100', 'flat', 50, 50, 100, NULL, NULL, 1000, 3, 1, ?, ?, 1, ?, ?, ?)
    `).run(SEED_IDS.COUPON_EKRIDE50, validFrom, validUntil, SEED_IDS.ADMIN_USER, now, now);

    const insertAddr = db.prepare(`
      INSERT OR IGNORE INTO user_addresses (
        id, user_id, label, custom_label, formatted_address, landmark,
        lat, lng, city, postal_code, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Bengaluru', ?, ?, ?, ?)
    `);
    insertAddr.run(
      '00000000-0000-4000-8900-000000000001',
      SEED_IDS.CUSTOMER_USER,
      'home',
      'Koramangala Home',
      '14th Main Rd, Koramangala 4th Block, Bengaluru',
      'Near BDA Complex',
      12.9352,
      77.6245,
      '560034',
      1,
      now,
      now
    );
    insertAddr.run(
      '00000000-0000-4000-8900-000000000002',
      SEED_IDS.CUSTOMER_USER,
      'work',
      'MG Road Office',
      'Church Street / MG Road Metro Station, Bengaluru',
      'Gate 2',
      12.9756,
      77.6066,
      '560001',
      0,
      now,
      now
    );

    // Sample completed booking (completed today)
    db.prepare(`
      INSERT OR IGNORE INTO bookings (
        id, booking_code, customer_id, captain_id, service_type, vehicle_type,
        status, city, pickup_address, pickup_lat, pickup_lng,
        drop_address, drop_lat, drop_lng, estimated_distance_km, estimated_duration_min,
        actual_distance_km, actual_duration_min, estimated_fare, discount_amount,
        tax_amount, final_fare, currency, payment_method, payment_status,
        ride_otp, assigned_at, arrived_at, picked_up_at, completed_at,
        created_at, updated_at
      ) VALUES (
        ?, 'EKR-1001', ?, ?, 'bike', 'bike_standard',
        'completed', 'Bengaluru', '14th Main Rd, Koramangala 4th Block, Bengaluru', 12.9352, 77.6245,
        'MG Road Metro Station, Bengaluru', 12.9756, 77.6066, 6.1, 14,
        6.2, 15, 76.5, 0,
        3.64, 76.5, 'INR', 'upi', 'paid',
        '4821', ?, ?, ?, ?,
        ?, ?
      )
    `).run(
      SEED_IDS.BOOKING_COMPLETED,
      SEED_IDS.CUSTOMER_USER,
      SEED_IDS.CAPTAIN1_PROFILE,
      now,
      now,
      now,
      now,
      now,
      now
    );

    db.prepare(`
      INSERT OR IGNORE INTO wallet_transactions (
        id, wallet_id, booking_id, tx_type, category, amount, balance_before, balance_after,
        status, reference_id, description, created_at
      ) VALUES (?, ?, ?, 'credit', 'trip_earning', 65.03, 2384.97, 2450, 'completed', 'EKR-1001', 'Trip earning for EKR-1001', ?)
    `).run('00000000-0000-4000-8210-000000000002', SEED_IDS.CAPTAIN1_WALLET, SEED_IDS.BOOKING_COMPLETED, now);

    // Sample active parcel booking (in searching state so both online captains stay available)
    db.prepare(`
      INSERT OR IGNORE INTO bookings (
        id, booking_code, customer_id, captain_id, service_type, vehicle_type,
        status, city, pickup_address, pickup_lat, pickup_lng,
        drop_address, drop_lat, drop_lng, estimated_distance_km, estimated_duration_min,
        estimated_fare, discount_amount, tax_amount, currency, payment_method, payment_status,
        ride_otp, notes, created_at, updated_at
      ) VALUES (
        ?, 'EKR-1002', ?, NULL, 'parcel', 'parcel_2w',
        'searching', 'Bengaluru', 'Indiranagar 100ft Road, Bengaluru', 12.9784, 77.6408,
        'Brigade Road, Ashok Nagar, Bengaluru', 12.9716, 77.6070, 4.65, 11,
        78.4, 0, 3.73, 'INR', 'wallet', 'pending',
        '7392', 'Handle document folder carefully', ?, ?
      )
    `).run(SEED_IDS.BOOKING_ACTIVE, SEED_IDS.CUSTOMER_USER, now, now);

    db.prepare(`
      INSERT OR IGNORE INTO parcel_details (
        id, booking_id, sender_name, sender_phone, recipient_name, recipient_phone,
        package_category, package_description, weight_kg, declared_value,
        is_fragile, requires_signature, pickup_otp, delivery_otp, created_at, updated_at
      ) VALUES (?, ?, 'Aarav Sharma', '9876543210', 'Meera Nair', '9845012345', 'Documents', 'Signed legal agreement envelope', 0.5, 500, 0, 1, '2468', '1357', ?, ?)
    `).run('00000000-0000-4000-8410-000000000001', SEED_IDS.BOOKING_ACTIVE, now, now);

    db.prepare(`
      INSERT OR IGNORE INTO payments (
        id, booking_id, user_id, amount, currency, method, status,
        gateway_provider, gateway_order_id, gateway_payment_id, gateway_signature,
        refund_amount, metadata, created_at, updated_at
      ) VALUES (?, ?, ?, 76.5, 'INR', 'upi', 'paid', 'mock_razorpay', 'order_seed_1001', 'pay_seed_1001', 'sig_seed_1001', 0, '{}', ?, ?)
    `).run(SEED_IDS.PAYMENT_COMPLETED, SEED_IDS.BOOKING_COMPLETED, SEED_IDS.CUSTOMER_USER, now, now);

    db.prepare(`
      INSERT OR IGNORE INTO ratings (
        id, booking_id, rater_id, ratee_id, rater_role, score, tags, comment, created_at
      ) VALUES (?, ?, ?, ?, 'customer', 5, ?, 'Smooth and quick bike ride!', ?)
    `).run(
      '00000000-0000-4000-8510-000000000001',
      SEED_IDS.BOOKING_COMPLETED,
      SEED_IDS.CUSTOMER_USER,
      SEED_IDS.CAPTAIN1_USER,
      JSON.stringify(['polite', 'on_time', 'safe_riding']),
      now
    );

    db.prepare(`
      INSERT OR IGNORE INTO support_tickets (
        id, ticket_code, user_id, booking_id, category, priority, status,
        subject, description, created_at, updated_at
      ) VALUES (?, 'TKT-1001', ?, ?, 'fare_dispute', 'medium', 'open', 'Toll charge clarification on ride', 'Wanted to check whether state road toll is included in the estimated fare breakdown.', ?, ?)
    `).run(
      SEED_IDS.TICKET_SAMPLE,
      SEED_IDS.CUSTOMER_USER,
      SEED_IDS.BOOKING_COMPLETED,
      now,
      now
    );

    ensureDefaultCityZones(db);
    ensureDefaultStickerAds(db);
  });
}

export function ensureDefaultStickerAds(db: DatabaseSync): void {
  const now = nowIso();
  const ads = [
    {
      id: '00000000-0000-4000-8701-000000000001',
      title: 'Flat 20% OFF on Bike & Auto Rides',
      subtitle: 'Tap to apply code EKRIDE20 on your next local ride in Dalsinghsarai & Bengaluru.',
      badgeText: 'STICKER OFFER',
      promoCode: 'EKRIDE20',
      targetAudience: 'customer',
      bgColor: '#1E3A8A',
      textColor: '#FFFFFF',
      ctaLabel: 'Apply Code',
      priority: 100,
    },
    {
      id: '00000000-0000-4000-8701-000000000002',
      title: 'Fast Local Parcel Delivery from ₹39',
      subtitle: 'Send parcels safely across town with live pickup & delivery OTP tracking.',
      badgeText: 'PARCEL DEAL',
      promoCode: null,
      targetAudience: 'customer',
      bgColor: '#065F46',
      textColor: '#FFFFFF',
      ctaLabel: 'Book Parcel',
      priority: 80,
    },
    {
      id: '00000000-0000-4000-8701-000000000003',
      title: 'Zero Commission Bonus Hour (5 PM – 9 PM)',
      subtitle: 'Complete 10 verified rides today and earn ₹250 instant bonus in your wallet!',
      badgeText: 'CAPTAIN BONUS',
      promoCode: null,
      targetAudience: 'captain',
      bgColor: '#7C2D12',
      textColor: '#FFFFFF',
      ctaLabel: 'Go Online',
      priority: 100,
    },
  ];

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO sticker_ads (
      id, title, subtitle, badge_text, promo_code, target_audience,
      city, bg_color, text_color, cta_label, priority, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 1, ?, ?)
  `);

  for (const ad of ads) {
    stmt.run(
      ad.id,
      ad.title,
      ad.subtitle,
      ad.badgeText,
      ad.promoCode,
      ad.targetAudience,
      ad.bgColor,
      ad.textColor,
      ad.ctaLabel,
      ad.priority,
      now,
      now
    );
  }
}

export function ensureDefaultCityZones(db: DatabaseSync): void {
  const now = nowIso();
  const defaults = [
    {
      id: '00000000-0000-4000-8601-000000000001',
      city: 'Dalsinghsarai',
      centerLat: 25.6687,
      centerLng: 85.8368,
      serviceRadiusKm: 15,
      isActive: 1,
      isLocked: 0,
      lockExclusive: 0,
    },
    {
      id: '00000000-0000-4000-8601-000000000002',
      city: 'Samastipur',
      centerLat: 25.8629,
      centerLng: 85.781,
      serviceRadiusKm: 20,
      isActive: 1,
      isLocked: 0,
      lockExclusive: 0,
    },
    {
      id: '00000000-0000-4000-8601-000000000003',
      city: 'Bengaluru',
      centerLat: 12.9716,
      centerLng: 77.5946,
      serviceRadiusKm: 35,
      isActive: 1,
      isLocked: 0,
      lockExclusive: 0,
    },
  ];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO city_zones (
      id, city, center_lat, center_lng, service_radius_km,
      is_active, is_locked, lock_exclusive, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const z of defaults) {
    insert.run(
      z.id,
      z.city,
      z.centerLat,
      z.centerLng,
      z.serviceRadiusKm,
      z.isActive,
      z.isLocked,
      z.lockExclusive,
      now,
      now
    );
  }
}
