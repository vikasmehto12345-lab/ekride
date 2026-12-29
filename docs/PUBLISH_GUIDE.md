# Ekride Production Publishing & Deployment Guide

This runbook covers everything required to validate, containerize, deploy, and publish the **Ekride** multi-platform stack:

| Surface | Package / App | Bundle / Runtime | Port | Health / Entry |
|---|---|---|---|---|
| Shared Contracts | `@ekride/shared` (`packages/shared`) | TypeScript + Zod CJS build (`dist/index.js`) | — | Consumed by API, Admin, Mobile |
| Backend Gateway | `@ekride/api` (`apps/api`) | Node.js 22 (`dist/server.js`) HTTP + WS | `4000` | `GET /health`, `GET /api/health`, `WS /tracking/:booking_id` |
| Operations Web | `@ekride/admin` (`apps/admin`) | Next.js 15 App Router (`next start -p 3000`) | `3000` | `GET /` |
| Customer Mobile | `@ekride/customer-app` (`apps/customer-app`) | Expo SDK 52 (`com.ekride.customer`) | `8081` (dev) | `.aab` (Play Store) / `.ipa` (App Store) |
| Captain Mobile | `@ekride/captain-app` (`apps/captain-app`) | Expo SDK 52 (`com.ekride.captain`) | `8081` (dev) | `.aab` (Play Store) / `.ipa` (App Store) |

---

## 0. Security & Secrets Hygiene Gate (Run Before Any Release)

Verify every item before deploying containers or triggering mobile store builds:

1. **Never commit secrets or signing keys:** `.gitignore` ignores `.env`, `.env.*` (except `.env.example`), `*.pem`, `*service-account*.json`, `*-firebase-adminsdk-*.json`, `google-services.json`, `GoogleService-Info.plist`, `*.jks`, `*.keystore`, `*.p12`, `*.mobileprovision`, `*.ipa`, `*.aab`, `*.apk`, `data/`, and `uploads/`.
2. **Production JWT secrets required:** When `NODE_ENV=production`, `apps/api/src/config.ts` enforces that `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are set (minimum 16 chars; use 32+ random characters via `openssl rand -hex 32`) and automatically disables `OTP_DEV_BYPASS_CODE`.
3. **CORS lockdown:** Set `CORS_ORIGIN` to the exact comma-separated production origins (for example, `https://admin.ekride.example.com`).
4. **Mobile token storage:** Both `@ekride/customer-app` and `@ekride/captain-app` persist access and refresh tokens via `expo-secure-store` (Keychain on iOS, EncryptedSharedPreferences/Keystore on Android), never plain AsyncStorage.
5. **Pre-release workspace verification:**
   ```bash
   pnpm install --frozen-lockfile
   pnpm typecheck
   pnpm build
   pnpm test
   ```

---

## 1. Local Zero-Config Quickstart (SQLite + Next.js + Expo QR)

The repository ships with zero-config local persistence powered by Node 22 built-in `node:sqlite`, automatic idempotent demo seeding (`apps/api/src/seed.ts`), and local disk upload storage (`./uploads`).

1. **Prerequisites:** Node.js `>=22.0.0`, pnpm `>=9.0.0` (lockfile generated with `pnpm@12.21.0`).
2. **Environment & dependencies:**
   ```bash
   cp .env.example .env
   pnpm install
   pnpm build
   pnpm test
   ```
3. **Launch all surfaces (in separate terminals):**
   - **API Gateway (`http://localhost:4000`):**
     ```bash
     pnpm dev:api
     ```
   - **Admin Operations Web (`http://localhost:3000`):**
     ```bash
     pnpm dev:admin
     ```
   - **Customer Mobile App (Expo Go QR):**
     ```bash
     pnpm dev:customer
     ```
   - **Captain Mobile App (Expo Go QR on secondary Metro port):**
     ```bash
     pnpm --filter @ekride/captain-app start -- --port 8082
     ```
4. **Physical device testing over LAN:** Phones scanning the Expo QR code cannot reach `localhost`. Set your workstation LAN IP in `apps/customer-app/.env.local` and `apps/captain-app/.env.local`:
   ```dotenv
   EXPO_PUBLIC_API_URL=http://<YOUR_LAN_IP>:4000
   EXPO_PUBLIC_WS_URL=ws://<YOUR_LAN_IP>:4000
   ```
   Also append `http://<YOUR_LAN_IP>:8081` (or Expo Go origin if web) to `CORS_ORIGIN` if needed.

---

## 2. Docker Full-Stack Deployment (`docker-compose.yml`)

The root `docker-compose.yml` provisions the complete polyglot stack on an isolated bridge network with healthchecks and named volumes:

- `postgres` (`postgres:16-alpine`) — mounts `db/postgres/schema.sql` into `/docker-entrypoint-initdb.d/01-schema.sql`
- `redis` (`redis:7-alpine`) — AOF persistence enabled (`redis-server --appendonly yes`)
- `mongodb` (`mongo:7`) — initialized with `ekride_telemetry`
- `minio` (`minio/minio:latest`) — S3-compatible object storage (API `:9000`, Console `:9001`)
- `api` (`apps/api/Dockerfile`) — multi-stage Node 22 slim container, non-root `node` user, `HEALTHCHECK` on `/health`
- `admin` (`apps/admin/Dockerfile`) — multi-stage Node 22 slim container, non-root `node` user, `HEALTHCHECK` on `/`

### 2.1 Configure & Validate

1. Copy `.env.example` to `.env` and replace all secrets before starting:
   ```bash
   cp .env.example .env
   # Generate strong JWT secrets:
   openssl rand -hex 32
   ```
   Minimum values to update in `.env`:
   - `JWT_ACCESS_SECRET` (32+ random characters)
   - `JWT_REFRESH_SECRET` (32+ random characters)
   - `POSTGRES_PASSWORD` (if exposing outside localhost)
   - `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` (and matching `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`)
2. Validate Compose syntax and resolved environment interpolation:
   ```bash
   docker compose -f docker-compose.yml config -q
   ```

### 2.2 Start & Verify the Stack

```bash
docker compose up -d --build
docker compose ps
```

Verify runtime health:
```bash
curl -fsS http://localhost:4000/health
curl -I http://localhost:3000/
```

Create the MinIO asset bucket (`ekride-assets`) on first boot via MinIO Console (`http://localhost:9001`) or `mc`:
```bash
docker compose exec minio mc alias set local http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
docker compose exec minio mc mb --ignore-existing local/ekride-assets
```

> **Runtime persistence note:** The current `apps/api` runtime defaults to embedded `node:sqlite` for zero-config single-binary startup (`api_data` volume), while `docker-compose.yml` provisions PostgreSQL 16 (with `db/postgres/schema.sql`), Redis 7, MongoDB 7, and MinIO and injects `DATABASE_URL`, `REDIS_URL`, `MONGODB_URI`, and `S3_*` into `api` for multi-store adapter wiring and horizontal scaling.

### 2.3 Important Note on `NEXT_PUBLIC_*` in `apps/admin`

Next.js inlines `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` at **build time** inside `apps/admin/Dockerfile` (`ARG NEXT_PUBLIC_API_URL` / `ARG NEXT_PUBLIC_WS_URL`). When deploying behind a domain other than `http://localhost:4000`, pass the public HTTPS/WSS API URLs as Docker build args and rebuild the `admin` image:
```bash
docker compose build \
  --build-arg NEXT_PUBLIC_API_URL=https://api.ekride.example.com \
  --build-arg NEXT_PUBLIC_WS_URL=wss://api.ekride.example.com \
  admin
```

---

## 3. Google Cloud Run Deployment (Starter Tier vs. Cloud SQL Production)

Both `apps/api/Dockerfile` and `apps/admin/Dockerfile` are stateless container images running as non-root `node` on Node 22 slim, ready for Google Cloud Run.

### 3.1 Architecture Comparison: Starter Tier vs. Production Cloud SQL

| Dimension | Starter Tier / Prototype Mode | Production GCP Topology |
|---|---|---|
| **Compute** | Cloud Run (single service or demo revision, scale-to-zero) | Cloud Run (`min-instances >= 1` on API to avoid cold-start OTP/dispatch latency) |
| **Database** | Firebase Auth + Firestore (Starter Tier) or single-instance ephemeral demo | **Cloud SQL for PostgreSQL 16** (`db/postgres/schema.sql`) via Direct VPC Egress / Auth Proxy + daily automated backups |
| **Cache & GEO Dispatch** | In-process TTL map (single instance only) | **Memorystore for Redis** (required for multi-instance `GEOSEARCH`, dispatch locks, WS pub/sub) |
| **Telemetry & Chat Logs** | Local / omitted in prototype | **MongoDB Atlas (VPC peered)** or Firestore |
| **KYC & Proof Media** | Local disk only in local dev (do NOT use local disk on Cloud Run) | **Google Cloud Storage (GCS)** private bucket with HMAC S3 keys or signed URLs |
| **Cost Profile** | Free / minimal evaluation tier | Production SLA (`99.9%` uptime target) |

> **Warning on Cloud Run filesystems:** Cloud Run container filesystems are ephemeral and lost on container restarts or scaling events. Never rely on `./data/ekride.sqlite` or `./uploads` in production Cloud Run deployments—connect managed Cloud SQL and GCS before accepting real user traffic.

### 3.2 Deploying `@ekride/api` to Cloud Run

1. **Create Artifact Registry repository & configure Docker auth:**
   ```bash
   export PROJECT_ID="your-gcp-project-id"
   export REGION="asia-south1"

   gcloud artifacts repositories create ekride \
     --repository-format=docker \
     --location="$REGION" \
     --project="$PROJECT_ID"

   gcloud auth configure-docker "${REGION}-docker.pkg.dev"
   ```
2. **Store production secrets in Secret Manager** (never pass raw secrets in git or plain flags):
   ```bash
   printf '%s' "$(openssl rand -hex 32)" | gcloud secrets create ekride-jwt-access --data-file=- --project="$PROJECT_ID"
   printf '%s' "$(openssl rand -hex 32)" | gcloud secrets create ekride-jwt-refresh --data-file=- --project="$PROJECT_ID"
   ```
3. **Build, push, and deploy `@ekride/api`:**
   ```bash
   docker build -f apps/api/Dockerfile \
     -t "${REGION}-docker.pkg.dev/${PROJECT_ID}/ekride/api:latest" .
   docker push "${REGION}-docker.pkg.dev/${PROJECT_ID}/ekride/api:latest"

   gcloud run deploy ekride-api \
     --project="$PROJECT_ID" \
     --region="$REGION" \
     --image="${REGION}-docker.pkg.dev/${PROJECT_ID}/ekride/api:latest" \
     --port=4000 \
     --allow-unauthenticated \
     --timeout=3600 \
     --session-affinity \
     --set-env-vars="NODE_ENV=production,DB_MODE=postgres,STORAGE_MODE=cloud,CORS_ORIGIN=https://admin.ekride.example.com" \
     --set-secrets="JWT_ACCESS_SECRET=ekride-jwt-access:latest,JWT_REFRESH_SECRET=ekride-jwt-refresh:latest"
   ```
   - `--timeout=3600` and `--session-affinity` support long-lived WebSocket connections on `/tracking/:booking_id`.
   - For Cloud SQL PostgreSQL, add `--add-cloudsql-instances="${PROJECT_ID}:${REGION}:ekride-pg"` and inject `DATABASE_URL` via Secret Manager, after initializing `db/postgres/schema.sql`.

### 3.3 Deploying `@ekride/admin` to Cloud Run

1. Capture the deployed API HTTPS URL (`API_URL`), then build `@ekride/admin` with `NEXT_PUBLIC_*` build args:
   ```bash
   export API_URL="https://ekride-api-xxxxxxxxxx-el.a.run.app"
   export WS_URL="wss://ekride-api-xxxxxxxxxx-el.a.run.app"

   docker build -f apps/admin/Dockerfile \
     --build-arg NEXT_PUBLIC_API_URL="$API_URL" \
     --build-arg NEXT_PUBLIC_WS_URL="$WS_URL" \
     -t "${REGION}-docker.pkg.dev/${PROJECT_ID}/ekride/admin:latest" .
   docker push "${REGION}-docker.pkg.dev/${PROJECT_ID}/ekride/admin:latest"

   gcloud run deploy ekride-admin \
     --project="$PROJECT_ID" \
     --region="$REGION" \
     --image="${REGION}-docker.pkg.dev/${PROJECT_ID}/ekride/admin:latest" \
     --port=3000 \
     --allow-unauthenticated \
     --set-env-vars="NODE_ENV=production"
   ```
2. Update `CORS_ORIGIN` on `ekride-api` to include the deployed `ekride-admin` Cloud Run URL (or custom domain).

---

## 4. CI/CD Workflows (GitHub Actions)

Two workflows are configured under `.github/workflows/`:

1. **CI Pipeline (`.github/workflows/ci.yml`)** — triggers on `push` to `main`/`master` and all `pull_request` events:
   - `pnpm install --frozen-lockfile`
   - `pnpm typecheck`
   - `pnpm build`
   - `pnpm test`
   - `docker compose -f docker-compose.yml config -q` + Buildx verification of `apps/api/Dockerfile` and `apps/admin/Dockerfile`.
2. **Mobile Release Pipeline (`.github/workflows/mobile-release.yml`)** — triggers manually via `workflow_dispatch` (selecting app `both|customer-app|captain-app`, platform `all|android|ios`, profile `production|preview|development`, and optional `auto_submit`) or via Git tags (`mobile-v*`, `customer-v*`, `captain-v*`).
   - Required GitHub **Repository Secrets**:
     - `EXPO_TOKEN` — Expo Robot/Access Token from [expo.dev](https://expo.dev) -> Account Settings -> Access Tokens
     - `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` — production Google Maps API key (if configured)
   - Recommended GitHub **Repository Variables**:
     - `EXPO_PUBLIC_API_URL` — production HTTPS API URL
     - `EXPO_PUBLIC_WS_URL` — production WSS tracking URL

---

## 5. Google Play Store Publishing Checklist (`.aab`)

Both mobile apps are pre-configured in `apps/customer-app/eas.json` and `apps/captain-app/eas.json` with:
- `"appVersionSource": "remote"`
- `"production"` profile -> `"autoIncrement": true` and `"android": { "buildType": "app-bundle" }` (`.aab`)
- `"preview"` profile -> `"android": { "buildType": "apk" }` for internal QA sideloading

### Step-by-Step Android Release

1. **Link EAS project IDs (one-time per app):**
   ```bash
   npx eas-cli login
   cd apps/customer-app && npx eas-cli init
   cd ../captain-app && npx eas-cli init
   ```
   Verify `extra.eas.projectId` is populated in each `app.json` and confirm unique package IDs:
   - Customer App: `com.ekride.customer`
   - Captain App: `com.ekride.captain`
2. **Verify permissions (`app.json`) before build:**
   - Customer App: `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`
   - Captain App: `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `CAMERA`
   - No unused dangerous permissions (no background location, contacts, or SMS read permissions unless explicitly required and justified).
3. **Configure signing keys OUTSIDE Git:**
   - Let EAS manage the Android Upload Keystore (`eas credentials --platform android`) OR upload your existing keystore via `eas credentials`—**never** commit `*.jks` or `*.keystore` files into the repository.
   - Store an encrypted backup of the upload keystore and SHA-1/SHA-256 fingerprints in your organization password vault.
   - Enable **Google Play App Signing** in Play Console.
4. **Replace placeholder icons & splash assets:**
   - Replace placeholder PNGs in `apps/customer-app/assets/` and `apps/captain-app/assets/` (`icon.png` 1024x1024, `adaptive-icon.png` 1024x1024 foreground, `splash-icon.png`) with final brand artwork.
5. **Configure production build environment variables** in EAS (`eas env:create`) or GitHub Actions (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_WS_URL`, `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`).
6. **Build production `.aab` bundles:**
   ```bash
   # Customer App (.aab)
   cd apps/customer-app
   eas build --platform android --profile production --non-interactive

   # Captain App (.aab)
   cd ../captain-app
   eas build --platform android --profile production --non-interactive
   ```
   Or trigger **Actions -> Ekride Mobile Release (Expo EAS)** in GitHub.
7. **Play Console Store Listing & Compliance (for both apps):**
   - App icon (`512x512` PNG), Feature graphic (`1024x500` PNG/JPEG), at least 2–8 phone screenshots (`16:9` or `9:16`), short & full descriptions.
   - Hosted **Privacy Policy URL** (public HTTPS page covering location, phone OTP, KYC docs for Captain, payments).
   - **Data Safety** form: declare phone number (account auth), precise/approximate location (pickup, matching, live tracking), financial/payment transactions, and (for Captain) camera/photos/government ID docs for KYC and parcel proof.
   - **App Access instructions:** provide Google Play reviewers with a working test phone number and non-SMS/static reviewer verification flow (do not expect reviewers to receive live Indian SMS OTPs).
   - Content rating questionnaire + target audience declaration.
8. **Submit to Internal / Closed Testing -> Production:**
   - Optionally configure a Play Service Account JSON in EAS (`eas submit --platform android --profile production`)—keep the service account JSON outside git or in EAS/GitHub Secrets only—or download the `.aab` from Expo Dashboard and upload manually to Play Console.
   - Roll out first to **Internal Testing**, verify on physical Android devices, promote to **Closed Testing**, and then start a staged **Production** rollout (e.g., 10% -> 50% -> 100%).

---

## 6. Apple App Store Publishing Checklist (`.ipa`)

Both apps configure `"supportsTablet": false` and `"ios": { "buildConfiguration": "Release" }` in `eas.json`:
- Customer App bundle identifier: `com.ekride.customer`
- Captain App bundle identifier: `com.ekride.captain`

### Step-by-Step iOS Release

1. **Apple Developer Program & Identifiers:**
   - Enroll in Apple Developer Program (\$99/year).
   - Register App IDs `com.ekride.customer` and `com.ekride.captain` in Apple Developer Portal with required capabilities (Push Notifications if FCM/APNs enabled).
   - Create corresponding app records in **App Store Connect**.
2. **Manage signing certificates & provisioning profiles OUTSIDE Git:**
   - Use EAS Managed Credentials (`eas credentials --platform ios`) with an App Store Connect API Key (`.p8`)—never commit `.p12`, `.mobileprovision`, or `.p8` files.
3. **Verify `Info.plist` usage descriptions & Privacy Manifest:**
   - `apps/customer-app/app.json`: `NSLocationWhenInUseUsageDescription` is set with a clear user-facing explanation.
   - `apps/captain-app/app.json`: `NSLocationWhenInUseUsageDescription` and `NSCameraUsageDescription` are set.
   - Audit third-party Expo/RN SDKs (`expo-secure-store`, `expo-location`, etc.) during `expo prebuild` / EAS build to ensure `PrivacyInfo.xcprivacy` declares Required Reason APIs (such as `UserDefaults` / file timestamps if referenced by dependencies).
4. **Verify App Icons:**
   - iOS App Store rejects 1024x1024 `icon.png` files with an alpha channel/transparency; ensure `apps/*/assets/icon.png` is an opaque `1024x1024` RGB PNG.
5. **Build production `.ipa` archives:**
   ```bash
   # Customer App (.ipa)
   cd apps/customer-app
   eas build --platform ios --profile production --non-interactive

   # Captain App (.ipa)
   cd ../captain-app
   eas build --platform ios --profile production --non-interactive
   ```
6. **Submit to TestFlight & Complete App Store Connect Metadata:**
   ```bash
   eas submit --platform ios --profile production --non-interactive
   ```
   - Upload iPhone 6.7" and 6.5" screenshots, App Description, Keywords, Support URL, and public Privacy Policy URL.
   - Complete the **App Privacy** nutrition labels (Location, Contact Info/Phone, Financial Info, User Content/KYC docs for Captain).
   - Fill **App Review Information -> Sign-In Required** with a demo test account and clear verification instructions so Apple reviewers can log in without a live regional SIM card.
   - Verify on **TestFlight** across physical iOS devices, then click **Add for Review** in App Store Connect.

---

## 7. Final Pre-Publish Sign-Off Checklist

- [ ] `pnpm install --frozen-lockfile && pnpm typecheck && pnpm build && pnpm test` passes with zero errors
- [ ] `docker compose -f docker-compose.yml config -q` exits `0`
- [ ] `apps/api` `/health` and `/api/health` return `200 OK`
- [ ] Production `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` rotated (32+ chars) and stored in Secret Manager / `.env` (untracked)
- [ ] `CORS_ORIGIN` restricted to production domain(s)
- [ ] `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` baked for production Admin deployment
- [ ] `EXPO_PUBLIC_API_URL` / `EXPO_PUBLIC_WS_URL` set for production mobile builds
- [ ] Android `.aab` and iOS `.ipa` built via `production` profile with keystores/certs managed outside git
- [ ] Store screenshots, final opaque icons, Privacy Policy URL, Data Safety / App Privacy answers, and reviewer demo account verified
