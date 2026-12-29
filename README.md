# Ekride

Multi-service urban mobility, hyperlocal parcel delivery, and mini-truck logistics monorepo (**Bike Taxi**, **Auto**, **Cab**, **Parcel**, and **Trucks**).

## Monorepo Layout

| Workspace / Path | Description | Default Port |
|---|---|---|
| `packages/shared` (`@ekride/shared`) | Canonical TypeScript contracts, Zod validation schemas, deterministic pricing & Haversine distance utilities | — |
| `apps/api` (`@ekride/api`) | Express REST API + WebSocket live tracking gateway (`/health`, `/api/health`, `/tracking/:booking_id`) | `4000` |
| `apps/admin` (`@ekride/admin`) | Next.js 15 + Tailwind CSS Operations & Admin Control Panel | `3000` |
| `apps/customer-app` (`@ekride/customer-app`) | Expo SDK 52 React Native Customer App (`com.ekride.customer`) | `8081` |
| `apps/captain-app` (`@ekride/captain-app`) | Expo SDK 52 React Native Captain App (`com.ekride.captain`) | `8081` |
| `db/postgres/schema.sql` | Authoritative PostgreSQL 15+ relational schema (17 tables, triggers, indexes) | `5432` |
| `docker-compose.yml` | Full-stack container orchestration (Postgres 16, Redis 7, MongoDB 7, MinIO S3, API, Admin) | — |
| `docs/ARCHITECTURE.md` | System architecture, domain services, and SRS endpoint reference | — |
| `docs/PUBLISH_GUIDE.md` | Production deployment & publishing runbook (Docker, Cloud Run, Play Store, App Store) | — |

---

## Quickstart 1: Local Zero-Config (SQLite + Next.js + Expo QR)

Runs the entire platform locally with zero external databases using Node 22 built-in persistent `node:sqlite`, in-memory TTL/Pub-Sub adapters, and local `./uploads` file storage.

### Prerequisites

- **Node.js** `>= 22.0.0` (required for built-in `node:sqlite`)
- **pnpm** `>= 9.0.0` (lockfile generated with `pnpm@12.21.0`)
- **Expo Go** on iOS or Android (for scanning mobile QR codes)

### Setup & Verification

```bash
cp .env.example .env
pnpm install
pnpm typecheck
pnpm build
pnpm test
```

### Run Services (Separate Terminals)

1. **API Gateway (`http://localhost:4000`):**
   ```bash
   pnpm dev:api
   ```
   Verify readiness: `curl http://localhost:4000/health`

2. **Admin Operations Panel (`http://localhost:3000`):**
   ```bash
   pnpm dev:admin
   ```

3. **Customer App (Expo QR):**
   ```bash
   pnpm dev:customer
   ```

4. **Captain App (Expo QR on port 8082):**
   ```bash
   pnpm --filter @ekride/captain-app start -- --port 8082
   ```

> **Testing Expo Go on a physical phone:** Set `EXPO_PUBLIC_API_URL=http://<YOUR_LAN_IP>:4000` and `EXPO_PUBLIC_WS_URL=ws://<YOUR_LAN_IP>:4000` in `apps/customer-app/.env.local` and `apps/captain-app/.env.local` so mobile devices on your Wi-Fi reach your workstation API.

### Seeded Demo Accounts (Local Development)

When `NODE_ENV !== 'production'` and `OTP_DEV_BYPASS_CODE=123456` (default in `.env.example`), the API automatically seeds Bengaluru, Delhi, and Mumbai pricing, truck classes, coupon `EKRIDE50` (flat `₹50` off orders `>= ₹100`), and demo accounts:

| Role | Phone | Notes |
|---|---|---|
| `super_admin` | `+91 9000000001` | One-click **Demo Admin Sign-In** in Admin Web UI |
| `customer` | `+91 9876543210` | Aarav Sharma (`₹1,500` seeded wallet balance) |
| `captain` (Approved) | `+91 9111111111` | Rajesh Kumar — Online (`bike`, `parcel`) |
| `captain` (Approved) | `+91 9222222222` | Suresh Gowda — Online (`auto`, `cab`, `parcel`, `truck`) |
| `captain` (Pending KYC) | `+91 9333333333` | Vikram Patel — Review & approve in Admin KYC tab |

---

## Quickstart 2: Full-Stack Docker Compose

Brings up **PostgreSQL 16** (auto-initialized with `db/postgres/schema.sql`), **Redis 7**, **MongoDB 7**, **MinIO (S3)**, **API**, and **Admin** with healthchecks and named volumes:

```bash
cp .env.example .env
# Update JWT_ACCESS_SECRET and JWT_REFRESH_SECRET in .env before production use
docker compose -f docker-compose.yml config -q
docker compose up -d --build
```

Exposed local endpoints:
- **Admin Web UI:** `http://localhost:3000`
- **API Gateway:** `http://localhost:4000` (`GET /health`, `GET /api/health`)
- **MinIO S3 API / Console:** `http://localhost:9000` / `http://localhost:9001`
- **PostgreSQL / Redis / MongoDB:** `localhost:5432`, `localhost:6379`, `localhost:27017`

---

## CI/CD & Production Publishing

- **CI Pipeline (`.github/workflows/ci.yml`):** Runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `docker compose config -q`, and builds both Dockerfiles on every push and PR.
- **Mobile Release Pipeline (`.github/workflows/mobile-release.yml`):** Builds production Android `.aab` and iOS `.ipa` artifacts for `@ekride/customer-app` and `@ekride/captain-app` via Expo EAS (`EXPO_TOKEN` secret) on tag push or manual `workflow_dispatch`.

See **[docs/PUBLISH_GUIDE.md](./docs/PUBLISH_GUIDE.md)** for full instructions covering:
- Production security & secrets checklist
- Google Cloud Run deployment & Starter Tier vs. Cloud SQL architecture notes
- Google Play Store (`.aab`) & Apple App Store (`.ipa`) publishing steps
