import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { createApp, type CreatedApp } from '../src/app';
import { loadConfig } from '../src/config';
import { SEED_IDS } from '../src/seed';

interface JsonRes<T = any> {
  status: number;
  data: T;
  headers: Headers;
}

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function computeMockSignature(orderId: string, paymentId: string): string {
  return crypto
    .createHmac('sha256', 'ekride-mock-dev-secret')
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

describe('@ekride/api comprehensive integration & security suite', () => {
  let created: CreatedApp;
  let server: http.Server;
  let baseUrl: string;
  let wsBaseUrl: string;
  let serverPort: number;
  let tmpUploadDir: string;

  let adminToken = '';
  let customerToken = '';
  let customerRefreshToken = '';
  let captain1Token = '';
  let captain3Token = '';
  let createdBookingId = '';
  let createdParcelId = '';
  let createdTruckId = '';
  let createdPaymentId = '';

  async function req<T = any>(
    urlPath: string,
    options: {
      method?: string;
      token?: string;
      body?: unknown;
      origin?: string;
    } = {}
  ): Promise<JsonRes<T>> {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.token) {
      headers['Authorization'] = `Bearer ${options.token}`;
    }
    if (options.origin) {
      headers['Origin'] = options.origin;
    }

    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, data, headers: res.headers };
  }

  before(async () => {
    tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ekride-api-test-'));
    process.env.NODE_ENV = 'test';
    process.env.SQLITE_DB_PATH = ':memory:';
    process.env.LOCAL_UPLOAD_DIR = tmpUploadDir;
    process.env.OTP_DEV_BYPASS_CODE = '123456';

    const config = loadConfig();
    created = createApp({ dbPath: ':memory:', config, seed: true });
    server = http.createServer(created.app);
    created.attachWebSocket(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    serverPort = addr.port;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    created.close();
    fs.rmSync(tmpUploadDir, { recursive: true, force: true });
  });

  it('GET /health and GET /api/health return healthy status', async () => {
    const h1 = await req('/health');
    assert.equal(h1.status, 200);
    assert.equal(h1.data.status, 'ok');
    assert.equal(h1.data.dependencies.database, 'up');

    const h2 = await req('/api/health');
    assert.equal(h2.status, 200);
    assert.equal(h2.data.status, 'ok');
  });

  it('Enforces strict production/staging config checks and skips auto-seeding in production', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevAcc = process.env.JWT_ACCESS_SECRET;
    const prevRef = process.env.JWT_REFRESH_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_ACCESS_SECRET;
      delete process.env.JWT_REFRESH_SECRET;
      assert.throws(() => loadConfig(), /JWT_ACCESS_SECRET/);

      process.env.NODE_ENV = 'staging';
      process.env.JWT_ACCESS_SECRET = 'replace-with-32-char-secret-value-123';
      process.env.JWT_REFRESH_SECRET = 'strong-distinct-refresh-secret-value-456';
      assert.throws(() => loadConfig(), /JWT_ACCESS_SECRET/);

      process.env.NODE_ENV = 'production';
      process.env.JWT_ACCESS_SECRET = 'prod-strong-access-secret-value-32chars!';
      process.env.JWT_REFRESH_SECRET = 'prod-strong-access-secret-value-32chars!';
      assert.throws(() => loadConfig(), /must be distinct/);

      process.env.JWT_REFRESH_SECRET = 'prod-strong-refresh-secret-value-32chars!';
      const prodCfg = loadConfig();
      assert.equal(prodCfg.isStrictNonDev, true);
      assert.equal(prodCfg.otpDevBypassCode, null);

      const prodApp = createApp({ dbPath: ':memory:', config: prodCfg });
      const userCount = prodApp.context.db
        .prepare('SELECT COUNT(*) as cnt FROM users')
        .get() as { cnt: number };
      assert.equal(userCount.cnt, 0);
      prodApp.close();
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevAcc !== undefined) process.env.JWT_ACCESS_SECRET = prevAcc;
      else delete process.env.JWT_ACCESS_SECRET;
      if (prevRef !== undefined) process.env.JWT_REFRESH_SECRET = prevRef;
      else delete process.env.JWT_REFRESH_SECRET;
    }
  });

  it('Auth flow: cross-country-code isolation, send-otp cooldown, refresh rotation, and logout', async () => {
    // +1 9000000001 must NOT collide with +91 9000000001 (super_admin)
    const sendUs = await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+1', phone: '9000000001' },
    });
    assert.equal(sendUs.status, 200);
    const verifyUs = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+1', phone: '9000000001', otp: '123456' },
    });
    assert.equal(verifyUs.status, 200);
    assert.equal(verifyUs.data.data.user.countryCode, '+1');
    assert.equal(verifyUs.data.data.user.role, 'customer');
    assert.notEqual(verifyUs.data.data.user.id, SEED_IDS.ADMIN_USER);

    // Customer cannot self-register or sign in as super_admin
    const sendCust = await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9876543210' },
    });
    assert.equal(sendCust.status, 200);
    assert.equal(sendCust.data.data.devOtp, '123456');

    const badRoleVerify = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9876543210', otp: '123456', role: 'super_admin' },
    });
    assert.equal(badRoleVerify.status, 403);

    const custVerify = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9876543210', otp: '123456' },
    });
    assert.equal(custVerify.status, 200);
    assert.equal(custVerify.data.data.user.role, 'customer');
    assert.equal(custVerify.data.data.isNewUser, false);
    customerToken = custVerify.data.data.tokens.accessToken;
    customerRefreshToken = custVerify.data.data.tokens.refreshToken;

    // Refresh token rotation + replay rejection
    const refreshRes = await req('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: customerRefreshToken },
    });
    assert.equal(refreshRes.status, 200);
    const rotatedRefresh = refreshRes.data.data.tokens.refreshToken;
    assert.notEqual(rotatedRefresh, customerRefreshToken);

    const replayRes = await req('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: customerRefreshToken },
    });
    assert.equal(replayRes.status, 401);

    // Logout revokes token family
    const logoutRes = await req('/auth/logout', {
      method: 'POST',
      body: { refreshToken: rotatedRefresh },
    });
    assert.equal(logoutRes.status, 200);

    const postLogoutRefresh = await req('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: rotatedRefresh },
    });
    assert.equal(postLogoutRefresh.status, 401);

    // Send-OTP cap per 10 min on a disposable phone
    for (let i = 0; i < 5; i++) {
      const r = await req('/auth/send-otp', {
        method: 'POST',
        body: { countryCode: '+91', phone: '9999900000' },
      });
      assert.equal(r.status, 200);
    }
    const capped = await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9999900000' },
    });
    assert.equal(capped.status, 429);

    // Re-login customer cleanly for subsequent tests
    await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9876543210' },
    });
    const custLogin2 = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9876543210', otp: '123456' },
    });
    customerToken = custLogin2.data.data.tokens.accessToken;

    // Admin sign-in using role: 'admin' (super_admin permitted)
    await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9000000001', role: 'admin' },
    });
    const adminVerify = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9000000001', otp: '123456', role: 'admin' },
    });
    assert.equal(adminVerify.status, 200);
    assert.equal(adminVerify.data.data.user.role, 'super_admin');
    adminToken = adminVerify.data.data.tokens.accessToken;

    // Captain 1 sign-in
    await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9111111111', role: 'captain' },
    });
    const cap1Verify = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9111111111', otp: '123456', role: 'captain' },
    });
    assert.equal(cap1Verify.status, 200);
    captain1Token = cap1Verify.data.data.tokens.accessToken;

    // Captain 3 (pending KYC) sign-in
    await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9333333333', role: 'captain' },
    });
    const cap3Verify = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9333333333', otp: '123456', role: 'captain' },
    });
    assert.equal(cap3Verify.status, 200);
    captain3Token = cap3Verify.data.data.tokens.accessToken;
  });

  it('User profile and addresses endpoints', async () => {
    const profile = await req('/user/profile', { token: customerToken });
    assert.equal(profile.status, 200);
    assert.equal(profile.data.data.phone, '9876543210');

    const updated = await req('/user/profile', {
      method: 'PUT',
      token: customerToken,
      body: { fullName: 'Aarav S. Updated' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.data.fullName, 'Aarav S. Updated');

    const badAvatar = await req('/user/profile', {
      method: 'PUT',
      token: customerToken,
      body: { avatarUrl: 'javascript:alert(1)' },
    });
    assert.equal(badAvatar.status, 400);

    const addrs = await req('/user/addresses', { token: customerToken });
    assert.equal(addrs.status, 200);
    assert(addrs.data.data.length >= 2);

    const addedAddr = await req('/user/addresses', {
      method: 'POST',
      token: customerToken,
      body: {
        label: 'other',
        customLabel: 'Gym',
        formattedAddress: 'Indiranagar 12th Main, Bengaluru',
        lat: 12.9718,
        lng: 77.6412,
        city: 'Bengaluru',
        isDefault: false,
      },
    });
    assert.equal(addedAddr.status, 201);
    assert.equal(addedAddr.data.data.customLabel, 'Gym');
  });

  it('Fare estimate and city pricing', async () => {
    const pricing = await req('/pricing/city/Bengaluru');
    assert.equal(pricing.status, 200);
    assert.equal(pricing.data.data.pricing.length, 12);

    const invalidCity = await req('/pricing/city/123$$');
    assert.equal(invalidCity.status, 400);

    const est = await req('/fare/estimate', {
      method: 'POST',
      token: customerToken,
      body: {
        city: 'Bengaluru',
        serviceType: 'cab',
        vehicleType: 'cab_mini',
        pickup: { lat: 12.9352, lng: 77.6245 },
        drop: { lat: 12.9956, lng: 77.6566 },
        couponCode: 'EKRIDE50',
      },
    });
    assert.equal(est.status, 200);
    assert.equal(est.data.data.breakdown.discountAmount, 50);
    assert(est.data.data.breakdown.totalFare > 0);
  });

  it('Booking creation, matching, OTP redaction, WS ticket auth + malformed Host resilience, status OTP guard, payment HMAC & rating', async () => {
    const bookingRes = await req('/bookings/create', {
      method: 'POST',
      token: customerToken,
      body: {
        serviceType: 'bike',
        vehicleType: 'bike_standard',
        city: 'Bengaluru',
        pickup: {
          address: 'MG Road, Bengaluru',
          lat: 12.9716,
          lng: 77.5946,
        },
        drop: {
          address: 'Koramangala 4th Block, Bengaluru',
          lat: 12.9352,
          lng: 77.6245,
        },
        paymentMethod: 'upi',
      },
    });
    assert.equal(bookingRes.status, 201);
    createdBookingId = bookingRes.data.data.id;
    assert.equal(bookingRes.data.data.status, 'searching');
    const rideOtp = bookingRes.data.data.rideOtp;
    assert(rideOtp);

    // Ownership guard: captain3 cannot view customer booking
    const forbiddenView = await req(`/bookings/${createdBookingId}`, {
      token: captain3Token,
    });
    assert.equal(forbiddenView.status, 403);

    // Find captain & autoAssign
    const matchRes = await req('/matching/find-captain', {
      method: 'POST',
      token: customerToken,
      body: { bookingId: createdBookingId, radiusKm: 10, autoAssign: true },
    });
    assert.equal(matchRes.status, 200);
    assert.equal(matchRes.data.data.autoAssigned, true);
    assert.equal(matchRes.data.data.booking.status, 'assigned');

    // Captain viewing assigned booking sees redacted rideOtp = null
    const capView = await req(`/bookings/${createdBookingId}`, { token: captain1Token });
    assert.equal(capView.status, 200);
    assert.equal(capView.data.data.rideOtp, null);

    // Unassigned captain cannot push GPS location for this booking
    const fakeGps = await req('/captain/location/update', {
      method: 'POST',
      token: captain3Token,
      body: { bookingId: createdBookingId, lat: 12.96, lng: 77.6 },
    });
    assert.equal(fakeGps.status, 403);

    // Unauthenticated WS upgrade is rejected
    await assert.rejects(
      new Promise((resolve, reject) => {
        const badWs = new WebSocket(`${wsBaseUrl}/tracking/${createdBookingId}`);
        badWs.on('open', () => {
          badWs.close();
          resolve('opened');
        });
        badWs.on('error', reject);
      })
    );

    // Malformed WS Host header returns 400 and does NOT crash server
    const malformedHostRes = await new Promise<string>((resolve, reject) => {
      const sock = net.connect(serverPort, '127.0.0.1', () => {
        sock.write(
          `GET /tracking/${createdBookingId} HTTP/1.1\r\nHost: bad host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      let chunks = '';
      sock.on('data', (d) => (chunks += d.toString()));
      sock.on('end', () => resolve(chunks));
      sock.on('error', reject);
    });
    assert(malformedHostRes.startsWith('HTTP/1.1 400'));

    // Issue single-use WS ticket
    const ticketRes = await req('/auth/ws-ticket', {
      method: 'POST',
      token: customerToken,
      body: { bookingId: createdBookingId },
    });
    assert.equal(ticketRes.status, 200);
    const wsTicket = ticketRes.data.data.ticket;

    // Subscribe over WebSocket with single-use ticket and verify real-time tracking ping
    const wsMessages: any[] = [];
    const ws = new WebSocket(`${wsBaseUrl}/tracking/${createdBookingId}?ticket=${wsTicket}`);
    ws.on('message', (raw) => {
      wsMessages.push(JSON.parse(raw.toString()));
    });
    try {
      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => resolve());
        ws.on('error', reject);
      });

      await new Promise((r) => setTimeout(r, 80));
      assert(wsMessages.length >= 1, 'Expected initial WS snapshot');

      const locRes = await req('/captain/location/update', {
        method: 'POST',
        token: captain1Token,
        body: {
          bookingId: createdBookingId,
          lat: 12.96,
          lng: 77.605,
          heading: 180,
          speedKmh: 30,
        },
      });
      assert.equal(locRes.status, 200);

      await new Promise((r) => setTimeout(r, 80));
      assert(wsMessages.some((m) => m.lat === 12.96 && m.lng === 77.605));
    } finally {
      ws.close();
    }

    // Reusing same single-use WS ticket fails
    await assert.rejects(
      new Promise((resolve, reject) => {
        const reuseWs = new WebSocket(`${wsBaseUrl}/tracking/${createdBookingId}?ticket=${wsTicket}`);
        reuseWs.on('open', () => {
          reuseWs.close();
          resolve('opened');
        });
        reuseWs.on('error', reject);
      })
    );

    // Status progression: captain MUST provide OTP for picked_up
    const s1 = await req(`/bookings/${createdBookingId}/status`, {
      method: 'PATCH',
      token: captain1Token,
      body: { status: 'arriving' },
    });
    assert.equal(s1.status, 200);

    const missingOtp = await req(`/bookings/${createdBookingId}/status`, {
      method: 'PATCH',
      token: captain1Token,
      body: { status: 'picked_up' },
    });
    assert.equal(missingOtp.status, 400);
    assert.equal(missingOtp.data.error.code, 'OTP_REQUIRED');

    const wrongOtp = await req(`/bookings/${createdBookingId}/status`, {
      method: 'PATCH',
      token: captain1Token,
      body: { status: 'picked_up', otp: '0000' },
    });
    assert.equal(wrongOtp.status, 400);

    const s2 = await req(`/bookings/${createdBookingId}/status`, {
      method: 'PATCH',
      token: captain1Token,
      body: { status: 'picked_up', otp: rideOtp },
    });
    assert.equal(s2.status, 200);

    const s3 = await req(`/bookings/${createdBookingId}/status`, {
      method: 'PATCH',
      token: captain1Token,
      body: { status: 'completed' },
    });
    assert.equal(s3.status, 200);
    assert.equal(s3.data.data.status, 'completed');

    // Payment create: rejects tampered amount
    const badAmountPay = await req('/payments/create', {
      method: 'POST',
      token: customerToken,
      body: {
        bookingId: createdBookingId,
        amount: 1,
        method: 'upi',
      },
    });
    assert.equal(badAmountPay.status, 400);
    assert.equal(badAmountPay.data.error.code, 'AMOUNT_MISMATCH');

    const payRes = await req('/payments/create', {
      method: 'POST',
      token: customerToken,
      body: {
        bookingId: createdBookingId,
        amount: s3.data.data.finalFare,
        method: 'upi',
      },
    });
    assert.equal(payRes.status, 201);
    createdPaymentId = payRes.data.data.id;

    // Duplicate payment creation blocked
    const dupPay = await req('/payments/create', {
      method: 'POST',
      token: customerToken,
      body: {
        bookingId: createdBookingId,
        amount: s3.data.data.finalFare,
        method: 'upi',
      },
    });
    assert.equal(dupPay.status, 409);

    // Arbitrary mock signature rejected
    const badSig = await req('/payments/verify', {
      method: 'POST',
      token: customerToken,
      body: {
        paymentId: createdPaymentId,
        gatewayOrderId: payRes.data.data.gatewayOrderId,
        gatewayPaymentId: 'pay_test_999',
        gatewaySignature: 'arbitrary-forged-sig',
      },
    });
    assert.equal(badSig.status, 400);
    assert.equal(badSig.data.error.code, 'INVALID_SIGNATURE');

    const validSig = computeMockSignature(payRes.data.data.gatewayOrderId, 'pay_test_999');
    const verRes = await req('/payments/verify', {
      method: 'POST',
      token: customerToken,
      body: {
        paymentId: createdPaymentId,
        gatewayOrderId: payRes.data.data.gatewayOrderId,
        gatewayPaymentId: 'pay_test_999',
        gatewaySignature: validSig,
      },
    });
    assert.equal(verRes.status, 200);
    assert.equal(verRes.data.data.status, 'paid');

    // Submit rating
    const rateRes = await req('/rating/submit', {
      method: 'POST',
      token: customerToken,
      body: { bookingId: createdBookingId, score: 5, tags: ['safe_riding'] },
    });
    assert.equal(rateRes.status, 201);
  });

  it('Parcel OTP isolation, status bypass guard, Truck booking, Captain offers & Wallet withdrawal restriction', async () => {
    const parcelRes = await req('/parcel/create', {
      method: 'POST',
      token: customerToken,
      body: {
        city: 'Bengaluru',
        vehicleType: 'parcel_2w',
        pickup: { address: 'Indiranagar, Bengaluru', lat: 12.9784, lng: 77.6408 },
        drop: { address: 'HSR Layout, Bengaluru', lat: 12.9121, lng: 77.6446 },
        paymentMethod: 'wallet',
        senderName: 'Aarav',
        senderPhone: '9876543210',
        recipientName: 'Riya',
        recipientPhone: '9880011223',
        packageCategory: 'Electronics',
        weightKg: 1.5,
      },
    });
    assert.equal(parcelRes.status, 201);
    createdParcelId = parcelRes.data.data.id;
    const pickupOtp = parcelRes.data.data.parcelDetails.pickupOtp;
    const deliveryOtp = parcelRes.data.data.parcelDetails.deliveryOtp;

    // Captain offers endpoint lists searching parcel with redacted OTPs
    const offersRes = await req('/captain/offers', { token: captain1Token });
    assert.equal(offersRes.status, 200);
    const matchedOffer = offersRes.data.data.find((o: any) => o.id === createdParcelId);
    assert(matchedOffer, 'Captain 1 should see searching parcel offer');
    assert.equal(matchedOffer.rideOtp, null);
    assert.equal(matchedOffer.parcelDetails.pickupOtp, '****');
    assert.equal(matchedOffer.parcelDetails.deliveryOtp, '****');

    // Captain 1 accepts parcel
    const accRes = await req('/captain/accept', {
      method: 'POST',
      token: captain1Token,
      body: { bookingId: createdParcelId },
    });
    assert.equal(accRes.status, 200);
    assert.equal(accRes.data.data.parcelDetails.pickupOtp, '****');

    // PATCH /bookings/:id/status cannot bypass parcel pickup/delivery OTPs
    const bypassPickup = await req(`/bookings/${createdParcelId}/status`, {
      method: 'PATCH',
      token: captain1Token,
      body: { status: 'picked_up' },
    });
    assert.equal(bypassPickup.status, 400);
    assert.equal(bypassPickup.data.error.code, 'USE_PARCEL_OTP_ENDPOINT');

    // Delivery OTP before pickup verification fails
    const earlyDelivery = await req('/parcel/delivery-otp', {
      method: 'POST',
      token: captain1Token,
      body: { bookingId: createdParcelId, otp: deliveryOtp },
    });
    assert.equal(earlyDelivery.status, 409);

    const pOtp = await req('/parcel/pickup-otp', {
      method: 'POST',
      token: captain1Token,
      body: { bookingId: createdParcelId, otp: pickupOtp },
    });
    assert.equal(pOtp.status, 200);
    assert.equal(pOtp.data.data.status, 'picked_up');

    const dOtp = await req('/parcel/delivery-otp', {
      method: 'POST',
      token: captain1Token,
      body: { bookingId: createdParcelId, otp: deliveryOtp },
    });
    assert.equal(dOtp.status, 200);
    assert.equal(dOtp.data.data.status, 'completed');

    // Truck vehicles & book
    const trucks = await req('/truck/vehicles');
    assert.equal(trucks.status, 200);
    assert.equal(trucks.data.data.length, 4);

    const truckBook = await req('/truck/book', {
      method: 'POST',
      token: customerToken,
      body: {
        city: 'Bengaluru',
        vehicleType: 'truck_tata_ace',
        pickup: { address: 'Whitefield, Bengaluru', lat: 12.9698, lng: 77.7499 },
        drop: { address: 'Electronic City, Bengaluru', lat: 12.8452, lng: 77.6602 },
        cargoDescription: 'Office chairs and desks',
        helperCount: 2,
      },
    });
    assert.equal(truckBook.status, 201);
    createdTruckId = truckBook.data.data.id;

    // Cross-city captain cannot accept Bengaluru truck booking
    // Cancel truck booking (cancelledBy ignored & derived from customer role)
    const cancelRes = await req(`/bookings/${createdTruckId}/cancel`, {
      method: 'POST',
      token: customerToken,
      body: { reason: 'Schedule changed', cancelledBy: 'admin' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.data.status, 'cancelled');
    assert.equal(cancelRes.data.data.cancelledBy, 'customer');

    // Customer cannot withdraw from wallet
    const custWdr = await req('/wallet/withdraw', {
      method: 'POST',
      token: customerToken,
      body: { amount: 100, payoutMethod: 'upi', upiId: 'aarav@okicici' },
    });
    assert.equal(custWdr.status, 403);

    // Captain withdrawal creates pending transaction
    const balBefore = await req('/wallet/balance', { token: captain1Token });
    assert.equal(balBefore.status, 200);
    const wdr = await req('/wallet/withdraw', {
      method: 'POST',
      token: captain1Token,
      body: { amount: 100, payoutMethod: 'upi', upiId: 'rajesh@okicici' },
    });
    assert.equal(wdr.status, 200);
    assert.equal(wdr.data.data.wallet.balance, balBefore.data.data.wallet.balance - 100);
    assert.equal(wdr.data.data.transaction.status, 'pending');
  });

  it('Captain KYC magic bytes + re-review reset, offline accept block, Admin refund bookingId validation, and Support booking IDOR guard', async () => {
    // Pending captain cannot go online
    const onlineBlocked = await req('/captain/online-toggle', {
      method: 'POST',
      token: captain3Token,
      body: { isOnline: true },
    });
    assert.equal(onlineBlocked.status, 403);

    // Offline captain cannot accept bookings
    const offlineAccept = await req('/captain/accept', {
      method: 'POST',
      token: captain3Token,
      body: { bookingId: SEED_IDS.BOOKING_ACTIVE },
    });
    assert.equal(offlineAccept.status, 403);

    // Forged magic bytes rejected for image/png
    const badMagic = await req('/captain/kyc/upload', {
      method: 'POST',
      token: captain3Token,
      body: {
        docType: 'insurance',
        docNumber: 'INS-BAD',
        fileKey: 'evil.html',
        mimeType: 'image/png',
        contentBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
      },
    });
    assert.equal(badMagic.status, 400);
    assert.equal(badMagic.data.error.code, 'INVALID_FILE_MAGIC_BYTES');

    // Valid PNG magic bytes accepted and saved with mime-derived .png extension
    const kycUpload = await req('/captain/kyc/upload', {
      method: 'POST',
      token: captain3Token,
      body: {
        docType: 'insurance',
        docNumber: 'INS-2026-999',
        fileKey: 'vehicle_insurance.png',
        mimeType: 'image/png',
        contentBase64: VALID_PNG_BYTES.toString('base64'),
      },
    });
    assert.equal(kycUpload.status, 201);
    assert(kycUpload.data.data.fileKey.endsWith('.png'));
    const uploadedFile = path.join(tmpUploadDir, kycUpload.data.data.fileKey);
    assert.equal(fs.existsSync(uploadedFile), true);

    // Admin approve captain 3 -> goes online -> replaces critical doc -> resets to under_review & offline
    const appRes = await req('/admin/captain/approve', {
      method: 'POST',
      token: adminToken,
      body: { captainId: SEED_IDS.CAPTAIN3_PROFILE, decision: 'approved' },
    });
    assert.equal(appRes.status, 200);

    const onlineOk = await req('/captain/online-toggle', {
      method: 'POST',
      token: captain3Token,
      body: { isOnline: true, lat: 12.9352, lng: 77.6245 },
    });
    assert.equal(onlineOk.status, 200);
    assert.equal(onlineOk.data.data.isOnline, true);

    const criticalReplace = await req('/captain/kyc/upload', {
      method: 'POST',
      token: captain3Token,
      body: {
        docType: 'driving_license',
        docNumber: 'DL-NEW-999',
        fileKey: 'new_dl.png',
        mimeType: 'image/png',
        contentBase64: VALID_PNG_BYTES.toString('base64'),
      },
    });
    assert.equal(criticalReplace.status, 201);

    const blockedAfterReplace = await req('/captain/online-toggle', {
      method: 'POST',
      token: captain3Token,
      body: { isOnline: true },
    });
    assert.equal(blockedAfterReplace.status, 403);

    // Admin refund rejects mismatched bookingId
    const mismatchRefund = await req('/admin/refund', {
      method: 'POST',
      token: adminToken,
      body: {
        paymentId: createdPaymentId,
        bookingId: createdParcelId,
        amount: 10,
        reason: 'Wrong booking check',
      },
    });
    assert.equal(mismatchRefund.status, 400);
    assert.equal(mismatchRefund.data.error.code, 'BOOKING_MISMATCH');

    const refRes = await req('/admin/refund', {
      method: 'POST',
      token: adminToken,
      body: {
        paymentId: createdPaymentId,
        bookingId: createdBookingId,
        amount: 20,
        reason: 'Route detour compensation',
        refundToWallet: true,
      },
    });
    assert.equal(refRes.status, 200);
    assert.equal(refRes.data.data.status, 'partially_refunded');

    // Support ticket blocks linking someone else's bookingId
    const idorTicket = await req('/support/ticket', {
      method: 'POST',
      token: captain3Token,
      body: {
        bookingId: createdBookingId,
        category: 'fare_dispute',
        priority: 'medium',
        subject: 'Unauthorized booking link attempt',
        description: 'Attempting to attach another users booking ID.',
      },
    });
    assert.equal(idorTicket.status, 403);

    const ticketCreate = await req('/support/ticket', {
      method: 'POST',
      token: customerToken,
      body: {
        bookingId: createdBookingId,
        category: 'fare_dispute',
        priority: 'high',
        subject: 'Checking toll refund status',
        description: 'Confirming wallet credit for partial refund on ride.',
      },
    });
    assert.equal(ticketCreate.status, 201);

    const badStatusFilter = await req('/support/tickets?status=bogus', {
      token: adminToken,
    });
    assert.equal(badStatusFilter.status, 400);

    const ticketsList = await req('/support/tickets?status=open', {
      token: adminToken,
    });
    assert.equal(ticketsList.status, 200);
    assert(ticketsList.data.data.length >= 2);
  });

  it('Regression: cross-city /captain/accept blocked, send-otp preserves OTP lockout, ride OTP locks at 5 attempts, and prod fails closed on mock verify', async () => {
    // 1. Cross-city /captain/accept block: move captain 1 to Delhi temporarily
    const moveDelhi = await req('/captain/online-toggle', {
      method: 'POST',
      token: captain1Token,
      body: { isOnline: true, city: 'Delhi' },
    });
    assert.equal(moveDelhi.status, 200);

    const crossCityAccept = await req('/captain/accept', {
      method: 'POST',
      token: captain1Token,
      body: { bookingId: SEED_IDS.BOOKING_ACTIVE },
    });
    assert.equal(crossCityAccept.status, 403);
    assert.equal(crossCityAccept.data.error.code, 'CITY_MISMATCH');

    await req('/captain/online-toggle', {
      method: 'POST',
      token: captain1Token,
      body: { isOnline: true, city: 'Bengaluru' },
    });

    // 2. OTP lockout preserved when calling send-otp again
    const lockPhone = '9888800001';
    await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: lockPhone },
    });
    for (let i = 0; i < 5; i++) {
      const bad = await req('/auth/verify-otp', {
        method: 'POST',
        body: { countryCode: '+91', phone: lockPhone, otp: '999999' },
      });
      assert.equal(bad.status, 400);
    }
    const lockedVerify = await req('/auth/verify-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: lockPhone, otp: '123456' },
    });
    assert.equal(lockedVerify.status, 429);

    const sendWhileLocked = await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: lockPhone },
    });
    assert.equal(sendWhileLocked.status, 429);

    // 3. Ride OTP locks after 5 wrong attempts on PATCH /bookings/:id/status
    const rideRes = await req('/bookings/create', {
      method: 'POST',
      token: customerToken,
      body: {
        serviceType: 'bike',
        vehicleType: 'bike_standard',
        city: 'Bengaluru',
        pickup: { address: 'MG Road', lat: 12.9716, lng: 77.5946 },
        drop: { address: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
      },
    });
    assert.equal(rideRes.status, 201);
    const rId = rideRes.data.data.id;
    const realOtp = rideRes.data.data.rideOtp;

    const assignRes = await req('/matching/find-captain', {
      method: 'POST',
      token: customerToken,
      body: { bookingId: rId, radiusKm: 10, autoAssign: true },
    });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.data.data.autoAssigned, true);

    for (let i = 0; i < 5; i++) {
      const wrong = await req(`/bookings/${rId}/status`, {
        method: 'PATCH',
        token: captain1Token,
        body: { status: 'picked_up', otp: realOtp === '0000' ? '0001' : '0000' },
      });
      assert.equal(wrong.status, 400);
    }
    const lockedRideOtp = await req(`/bookings/${rId}/status`, {
      method: 'PATCH',
      token: captain1Token,
      body: { status: 'picked_up', otp: realOtp },
    });
    assert.equal(lockedRideOtp.status, 429);

    // 4. Production fails closed (503) on /payments/verify when PAYMENT_GATEWAY=mock
    const prevEnv = process.env.NODE_ENV;
    const prevAcc = process.env.JWT_ACCESS_SECRET;
    const prevRef = process.env.JWT_REFRESH_SECRET;
    const prevGw = process.env.PAYMENT_GATEWAY;
    let prodServer: http.Server | null = null;
    let prodCreated: CreatedApp | null = null;
    try {
      process.env.NODE_ENV = 'production';
      process.env.JWT_ACCESS_SECRET = 'prod-strong-access-secret-value-32chars!';
      process.env.JWT_REFRESH_SECRET = 'prod-strong-refresh-secret-value-32chars!';
      process.env.PAYMENT_GATEWAY = 'mock';
      const prodCfg = loadConfig();
      prodCreated = createApp({ dbPath: ':memory:', config: prodCfg, seed: true });
      prodServer = http.createServer(prodCreated.app);
      await new Promise<void>((resolve) => prodServer!.listen(0, '127.0.0.1', () => resolve()));
      const pAddr = prodServer.address();
      assert(pAddr && typeof pAddr === 'object');
      const pBase = `http://127.0.0.1:${pAddr.port}`;

      // Mint an access token for seeded customer using prod config
      const { signAccessToken } = await import('../src/middleware/auth');
      const tok = signAccessToken(
        { id: SEED_IDS.CUSTOMER_USER, role: 'customer', phone: '9876543210', countryCode: '+91' },
        prodCfg
      );
      const pvRes = await fetch(`${pBase}/payments/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({
          paymentId: SEED_IDS.PAYMENT_COMPLETED,
          gatewayOrderId: 'order_seed_1001',
          gatewayPaymentId: 'pay_seed_1001',
          gatewaySignature: 'sig_anything',
        }),
      });
      assert.equal(pvRes.status, 503);
    } finally {
      if (prodServer) {
        prodServer.closeAllConnections?.();
        await new Promise<void>((resolve) => prodServer!.close(() => resolve()));
      }
      prodCreated?.close();
      process.env.NODE_ENV = prevEnv;
      if (prevAcc !== undefined) process.env.JWT_ACCESS_SECRET = prevAcc;
      else delete process.env.JWT_ACCESS_SECRET;
      if (prevRef !== undefined) process.env.JWT_REFRESH_SECRET = prevRef;
      else delete process.env.JWT_REFRESH_SECRET;
      if (prevGw !== undefined) process.env.PAYMENT_GATEWAY = prevGw;
      else delete process.env.PAYMENT_GATEWAY;
    }
  });

  it('City zone lock, radius circle fence, ON/OFF toggle, city filter, audit log & webhook guard', async () => {
    // 1. Appoint City Head + Lock exclusively to Dalsinghsarai (10 km radius)
    const upsertRes = await req('/admin/zones/upsert', {
      method: 'POST',
      token: adminToken,
      body: {
        city: 'Dalsinghsarai',
        centerLat: 25.6687,
        centerLng: 85.8368,
        serviceRadiusKm: 10,
        isActive: true,
        isLocked: true,
        lockExclusive: true,
        cityHeadName: 'Rajesh Kumar',
        cityHeadPhone: '+919876543211',
      },
    });
    assert.equal(upsertRes.status, 200);
    assert.equal(upsertRes.data.data.cityHeadName, 'Rajesh Kumar');
    assert.equal(upsertRes.data.data.lockExclusive, true);

    // 2. Booking outside locked city fails with 403 CITY_LOCKED
    const blockedOutside = await req('/bookings/create', {
      method: 'POST',
      token: customerToken,
      body: {
        serviceType: 'bike',
        vehicleType: 'bike_standard',
        city: 'Bengaluru',
        pickup: { address: 'Indiranagar, Bengaluru', lat: 12.9784, lng: 77.6408 },
        drop: { address: 'Koramangala, Bengaluru', lat: 12.9352, lng: 77.6245 },
        paymentMethod: 'upi',
      },
    });
    assert.equal(blockedOutside.status, 403);
    assert.equal(blockedOutside.data.error.code, 'CITY_LOCKED');

    // 3. Booking inside Dalsinghsarai 10km circle succeeds
    const insideBooking = await req('/bookings/create', {
      method: 'POST',
      token: customerToken,
      body: {
        serviceType: 'bike',
        vehicleType: 'bike_standard',
        city: 'Dalsinghsarai',
        pickup: { address: 'Dalsinghsarai Chowk', lat: 25.6687, lng: 85.8368 },
        drop: { address: 'Dalsinghsarai Station', lat: 25.675, lng: 85.845 },
        paymentMethod: 'upi',
      },
    });
    assert.equal(insideBooking.status, 201);
    const dalsingBookingId = insideBooking.data.data.id;

    // 4. Turn Dalsinghsarai OFF -> fare estimate returns 403 CITY_DISABLED
    const offRes = await req('/admin/zones/toggle', {
      method: 'POST',
      token: adminToken,
      body: { city: 'Dalsinghsarai', isActive: false },
    });
    assert.equal(offRes.status, 200);

    const disabledEstimate = await req('/fare/estimate', {
      method: 'POST',
      token: customerToken,
      body: {
        serviceType: 'bike',
        vehicleType: 'bike_standard',
        city: 'Dalsinghsarai',
        pickup: { address: 'Dalsinghsarai Chowk', lat: 25.6687, lng: 85.8368 },
        drop: { address: 'Dalsinghsarai Station', lat: 25.675, lng: 85.845 },
      },
    });
    assert.equal(disabledEstimate.status, 403);
    assert.equal(disabledEstimate.data.error.code, 'CITY_DISABLED');

    // Restore Dalsinghsarai ON and release exclusive lock
    const restoreRes = await req('/admin/zones/toggle', {
      method: 'POST',
      token: adminToken,
      body: { city: 'Dalsinghsarai', isActive: true, lockExclusive: false },
    });
    assert.equal(restoreRes.status, 200);

    // 5. Create payment -> returns checkoutUrl & zero key exposure in API JSON, resumable via /payments/booking/:id
    const payCreate = await req('/payments/create', {
      method: 'POST',
      token: customerToken,
      body: {
        bookingId: dalsingBookingId,
        amount: insideBooking.data.data.estimatedFare,
        method: 'upi',
      },
    });
    assert.equal(payCreate.status, 201);
    assert(typeof payCreate.data.data.checkoutUrl === 'string' && payCreate.data.data.checkoutUrl.includes('/payments/checkout/'));
    assert.equal(payCreate.data.data.razorpayKeyId, undefined);

    const resumePay = await req(`/payments/booking/${dalsingBookingId}`, {
      token: customerToken,
    });
    assert.equal(resumePay.status, 200);
    assert.equal(resumePay.data.data.id, payCreate.data.data.id);

    // 6. Webhook rejects bad signature or fails closed if webhook secret not set
    const badWebhook = await req('/payments/webhook/razorpay', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'forged_webhook_sig' },
      body: { event: 'payment.captured', payload: {} },
    });
    assert(badWebhook.status === 400 || badWebhook.status === 503);

    // 7. Admin dashboard filtered by ?city=Dalsinghsarai returns filtered bookings + auditLogs
    const dashRes = await req('/admin/dashboard?city=Dalsinghsarai', {
      token: adminToken,
    });
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.data.data.activeCityFilter, 'Dalsinghsarai');
    assert(dashRes.data.data.recentBookings.every((b: { city: string }) => b.city === 'Dalsinghsarai'));
    assert(Array.isArray(dashRes.data.data.auditLogs) && dashRes.data.data.auditLogs.length >= 2);
  });

  it('Captain KYC 4-doc submit gate, Admin KYC doc view, and Sticker Ads CRUD + feed', async () => {
    // 1. Fresh captain login cannot submit KYC until all 4 required docs are uploaded
    const otpSend = await req('/auth/send-otp', {
      method: 'POST',
      body: { countryCode: '+91', phone: '9876500099', role: 'captain' },
    });
    assert.equal(otpSend.status, 200);

    const otpVerify = await req('/auth/verify-otp', {
      method: 'POST',
      body: {
        countryCode: '+91',
        phone: '9876500099',
        otp: otpSend.data.data.devOtp,
        role: 'captain',
        fullName: 'Fresh KYC Captain',
      },
    });
    assert.equal(otpVerify.status, 200);
    const freshToken = otpVerify.data.data.tokens.accessToken;

    const blockedSubmit = await req('/captain/kyc/submit', {
      method: 'POST',
      token: freshToken,
      body: {},
    });
    assert.equal(blockedSubmit.status, 400);
    assert.equal(blockedSubmit.data.error.code, 'INCOMPLETE_KYC_DOCUMENTS');

    // Upload all 4 required KYC docs
    let lastDocId = '';
    for (const dt of ['driving_license', 'vehicle_rc', 'aadhaar_or_id', 'profile_selfie']) {
      const up = await req('/captain/kyc/upload', {
        method: 'POST',
        token: freshToken,
        body: {
          docType: dt,
          docNumber: `DOC-${dt.toUpperCase()}`,
          fileKey: `${dt}.png`,
          mimeType: 'image/png',
          contentBase64: VALID_PNG_BYTES.toString('base64'),
        },
      });
      assert.equal(up.status, 201);
      lastDocId = up.data.data.id;
    }

    const kycCheck = await req('/captain/kyc', { token: freshToken });
    assert.equal(kycCheck.status, 200);
    assert.equal(kycCheck.data.data.allRequiredUploaded, true);

    const submitOk = await req('/captain/kyc/submit', {
      method: 'POST',
      token: freshToken,
      body: {},
    });
    assert.equal(submitOk.status, 200);
    assert.equal(submitOk.data.data.captain.kycStatus, 'under_review');

    // Admin can fetch private KYC document bytes
    const fileRes = await fetch(`${baseUrl}/captain/kyc/${lastDocId}/file`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(fileRes.status, 200);

    // 2. Sticker Ads CRUD + audience feed
    const adCreate = await req('/admin/ads/upsert', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'Dalsinghsarai Monsoon Sticker Offer',
        subtitle: 'Get Rs 20 OFF on your first Auto ride',
        badgeText: 'DALSINGH20',
        promoCode: 'DALSINGH20',
        targetAudience: 'customer',
        city: 'Dalsinghsarai',
        bgColor: '#1E3A8A',
        textColor: '#FFFFFF',
        priority: 99,
        isActive: true,
      },
    });
    assert.equal(adCreate.status, 200);
    const adId = adCreate.data.data.id;

    const feedRes = await req('/ads/active?audience=customer&city=Dalsinghsarai');
    assert.equal(feedRes.status, 200);
    assert(feedRes.data.data.some((a: { id: string }) => a.id === adId));

    const toggleOff = await req('/admin/ads/toggle', {
      method: 'POST',
      token: adminToken,
      body: { id: adId, isActive: false },
    });
    assert.equal(toggleOff.status, 200);
    assert.equal(toggleOff.data.data.isActive, false);

    const delRes = await req(`/admin/ads/${adId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delRes.status, 200);
  });
});
