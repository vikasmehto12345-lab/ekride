# Ekride System Architecture & Technical Specification

## 1. High-Level System Overview

Ekride is a multi-service urban mobility, hyperlocal parcel, and mini-truck logistics platform supporting **Bike Taxi**, **Auto**, **Cab**, **Parcel Delivery**, and **Goods/Truck Booking** across three client surfaces:
1. **Customer App** (`apps/customer-app`, Expo React Native)
2. **Captain App** (`apps/captain-app`, Expo React Native)
3. **Admin Web Panel** (`apps/admin`, Next.js + Tailwind CSS)

All clients share canonical TypeScript types, Zod validation schemas, and deterministic pricing/distance helpers from `@ekride/shared` (`packages/shared`).

```text
+-------------------+   +-------------------+   +-------------------+
|   Customer App    |   |    Captain App    |   |    Admin Panel    |
|  (Expo RN / Auth  |   |  (Expo RN / Auth  |   | (Next.js App Rtr  |
|   SecureStore)    |   |   SecureStore)    |   |  Role-Based Auth) |
+---------+---------+   +---------+---------+   +---------+---------+
          |                       |                       |
          +-----------------------+-----------------------+
                                  | HTTP (REST) + WS (3s Telemetry)
                                  v
+-------------------------------------------------------------------+
|               API Gateway (Express HTTP + WebSocket)              |
|  - Rate Limiter, CORS, Helmet, Request ID, Zod Validation         |
|  - Unified JWT Auth + RBAC (customer|captain|admin|super_admin)   |
|  - Readiness Endpoints: GET /health, GET /api/health              |
+-------------------------------------------------------------------+
  |         |          |          |         |         |       |    |
  v         v          v          v         v         v       v    v
Auth    Booking    Matching   Pricing   Payment   Notif.   Admin Support
Svc       Svc        Svc        Svc       Svc       Svc     Svc    Svc
  |         |          |          |         |         |       |    |
  +---------+----------+----------+---------+---------+-------+----+
            |                     |                   |            |
            v                     v                   v            v
     +------------+        +------------+      +------------+ +----------+
     | PostgreSQL |        |   Redis    |      |  MongoDB   | | S3/Local |
     | ACID Core  |        | GEO + Lock |      | Logs/Chats | | KYC/Proof|
     +------------+        +------------+      +------------+ +----------+
```

---

## 2. Service & Module Architecture (`apps/api`)

| Domain Service | Responsibilities | Primary Stores |
|---|---|---|
| **Auth Service** | Phone OTP generation & verification, rotating refresh tokens, RBAC guard, device registration | PostgreSQL, Redis |
| **Booking Service** | Booking creation (`bike`/`auto`/`cab`/`parcel`/`truck`), state transitions (`searching -> assigned -> arriving -> picked_up -> in_transit -> completed/cancelled`), ride/parcel OTP verification | PostgreSQL, Redis |
| **Matching Service** | Redis `GEOSEARCH` / distance captain lookup across expanding radii, dispatch offer locks, accept/reject cascade | Redis, PostgreSQL |
| **Pricing Service** | City & service-tier tariff lookup, surge & night surcharge calculation, coupon validation, deterministic parity with `@ekride/shared` | PostgreSQL, Redis |
| **Payment Service** | Cash, Wallet, UPI/Card gateway orders, signature verification, double-entry wallet ledger, captain payout withdrawal, admin refunds | PostgreSQL |
| **Notification Service** | SMS OTP (<10s SLA), FCM/Expo Push dispatch, WebSocket room broadcasts, persisted in-app inbox notifications | Redis Pub/Sub, PostgreSQL, MongoDB |
| **Admin Service** | Captain KYC review & approval, city pricing management, coupon CRUD, live ops overview, refund execution | PostgreSQL, S3/Local |
| **Support Service** | Booking-linked & general support tickets, priority assignment, SLA tracking, resolution notes | PostgreSQL |

---

## 3. Polyglot Persistence & Local Runtime Mode

### 3.1 PostgreSQL (Authoritative Transactional Store)
Schema in `db/postgres/schema.sql`: `users`, `user_addresses`, `captains`, `captain_kyc_docs`, `city_pricing`, `truck_vehicles`, `coupons`, `bookings`, `parcel_details`, `truck_bookings`, `payments`, `wallets`, `wallet_transactions`, `ratings`, `support_tickets`, `location_history`, `notifications`.

### 3.2 Redis, MongoDB & S3
- **Redis:** Live captain locations, OTP cache/rate limits, surge cache, WebSocket Pub/Sub.
- **MongoDB:** Chat messages, high-frequency 3s GPS pings, audit logs, notification logs.
- **S3 / Local Disk:** Private KYC docs, parcel pickup/delivery photos, cargo photos.

### 3.3 Dual Runtime Mode
- **Local Zero-Config (`DB_MODE=sqlite`, `STORAGE_MODE=local`):** Uses Node 22 built-in persistent SQLite (`node:sqlite`), in-memory TTL cache/pub-sub, and local `./uploads` storage so the full stack runs and passes tests in one command.
- **Docker / Cloud Production (`DB_MODE=postgres`, `STORAGE_MODE=cloud`):** Uses `docker-compose.yml` (PostgreSQL 16 + Redis 7 + MongoDB 7 + MinIO S3) or managed Cloud SQL / Redis / S3.

---

## 4. Core API List (Exact SRS Paths)

Unauthenticated probes: `GET /health`, `GET /api/health`

| Module | Endpoints |
|---|---|
| **Auth** | `POST /auth/send-otp`, `POST /auth/verify-otp`, `POST /auth/refresh` |
| **User** | `GET /user/profile`, `PUT /user/profile`, `GET /user/addresses`, `POST /user/addresses` |
| **Fare** | `POST /fare/estimate`, `GET /pricing/city/:city_id` |
| **Booking** | `POST /bookings/create`, `GET /bookings/history`, `GET /bookings/:id`, `POST /bookings/:id/cancel` |
| **Matching** | `POST /matching/find-captain`, `POST /captain/accept`, `POST /captain/reject` |
| **Tracking** | `WS /tracking/:booking_id`, `POST /captain/location/update` |
| **Payment** | `POST /payments/create`, `POST /payments/verify`, `GET /wallet/balance`, `POST /wallet/withdraw` |
| **Parcel** | `POST /parcel/create`, `POST /parcel/pickup-otp`, `POST /parcel/delivery-otp` |
| **Truck** | `POST /truck/book`, `GET /truck/vehicles` |
| **Captain** | `POST /captain/kyc/upload`, `POST /captain/online-toggle`, `GET /captain/earnings` |
| **Rating** | `POST /rating/submit` |
| **Admin** | `GET /admin/dashboard`, `POST /admin/captain/approve`, `POST /admin/coupon/create`, `POST /admin/refund` |
| **Support** | `POST /support/ticket`, `GET /support/ticket/:id` |

---

## 5. SLA Targets & Non-Functional Requirements

- **OTP Delivery:** `< 10 seconds`
- **Booking Assignment:** `< 30 seconds`
- **Live Location Update:** Every `3 seconds`
- **Payment Success Target:** `> 99%`
- **Availability:** `99.9%` uptime with daily database backup
- **Roles:** `customer`, `captain`, `admin`, `super_admin`
