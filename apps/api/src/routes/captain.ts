import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { z } from 'zod';
import {
  haversineKm,
  kycUploadSchema,
  onlineToggleSchema,
  type ServiceType,
} from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso, parseJsonArray, roundMoney, withTransaction } from '../db';
import {
  asyncHandler,
  badRequest,
  forbidden,
  notFound,
  parseSchema,
  sendSuccess,
} from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { ensureWallet } from '../services/bookingService';
import {
  hydrateBooking,
  mapCaptainProfile,
  mapKycDoc,
  mapWallet,
  mapWalletTransaction,
} from '../services/mappers';

const kycUploadBodySchema = kycUploadSchema.extend({
  contentBase64: z.string().max(15_000_000).optional(),
});

const MIME_EXT_MAP: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const CRITICAL_KYC_DOCS = new Set(['driving_license', 'vehicle_rc', 'aadhaar_or_id']);
export const REQUIRED_KYC_DOC_TYPES = [
  'driving_license',
  'vehicle_rc',
  'aadhaar_or_id',
  'profile_selfie',
] as const;

function validateMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.byteLength < 12) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'image/webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    default:
      return false;
  }
}

export function createCaptainRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.get(
    '/captain/offers',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const user = req.authUser!;
      const captainRow = ctx.db
        .prepare('SELECT * FROM captains WHERE user_id = ?')
        .get(user.id) as Record<string, unknown> | undefined;

      if (!captainRow) {
        throw notFound('Captain profile not found');
      }

      if (
        String(captainRow.kyc_status) !== 'approved' ||
        Number(captainRow.is_online) !== 1
      ) {
        sendSuccess(res, []);
        return;
      }

      const captainId = String(captainRow.id);
      const capServices = parseJsonArray<ServiceType>(captainRow.service_types);
      const capVehicle = String(captainRow.vehicle_type);
      const capLat = captainRow.current_lat != null ? Number(captainRow.current_lat) : null;
      const capLng = captainRow.current_lng != null ? Number(captainRow.current_lng) : null;

      const searchingRows = ctx.db
        .prepare(
          `SELECT * FROM bookings
           WHERE status = 'searching' AND LOWER(city) = LOWER(?)
           ORDER BY created_at DESC
           LIMIT 25`
        )
        .all(String(captainRow.city)) as Record<string, unknown>[];

      const offers = searchingRows
        .filter((row) => {
          const bookingId = String(row.id);
          const offer = ctx.dispatchOffers.get(bookingId);
          if (offer && offer.rejectedCaptainIds.has(captainId)) {
            return false;
          }
          const compatible =
            String(row.vehicle_type) === capVehicle ||
            capServices.includes(String(row.service_type) as ServiceType);
          return compatible;
        })
        .map((row) => {
          const hydrated = hydrateBooking(ctx.db, row, { viewerRole: 'captain' });
          const distanceFromCaptainKm =
            capLat != null && capLng != null
              ? roundMoney(
                  haversineKm(
                    { lat: capLat, lng: capLng },
                    { lat: hydrated.pickupLat, lng: hydrated.pickupLng }
                  )
                )
              : null;
          return {
            ...hydrated,
            distanceFromCaptainKm,
          };
        });

      sendSuccess(res, offers);
    })
  );

  router.post(
    '/captain/kyc/upload',
    express.json({ limit: '14mb' }),
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler(async (req, res) => {
      const body = parseSchema(kycUploadBodySchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      const captainRow = ctx.db
        .prepare('SELECT * FROM captains WHERE user_id = ?')
        .get(user.id) as Record<string, unknown> | undefined;

      if (!captainRow) {
        throw notFound('Captain profile not found');
      }

      if (ctx.config.isStrictNonDev && !body.contentBase64) {
        throw badRequest(
          'KYC document file contentBase64 is required',
          'FILE_CONTENT_REQUIRED'
        );
      }

      const ext = MIME_EXT_MAP[body.mimeType];
      if (!ext) {
        throw badRequest('Unsupported KYC document mimeType', 'UNSUPPORTED_MIME_TYPE');
      }

      const captainId = String(captainRow.id);
      const fileName = `${body.docType}_${crypto.randomUUID()}${ext}`;
      const kycCaptainRoot = path.resolve(ctx.config.uploadDir, 'kyc', captainId);
      const storedFileKey = `kyc/${captainId}/${fileName}`;

      if (body.contentBase64) {
        const cleanedB64 = body.contentBase64.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleanedB64, 'base64');
        if (buffer.byteLength === 0) {
          throw badRequest('Empty or invalid base64 file content', 'INVALID_FILE_CONTENT');
        }
        if (buffer.byteLength > ctx.config.maxUploadSizeBytes) {
          throw badRequest('Uploaded KYC file exceeds maximum allowed size', 'FILE_TOO_LARGE');
        }
        if (!validateMagicBytes(buffer, body.mimeType)) {
          throw badRequest(
            `Uploaded file content does not match declared mimeType '${body.mimeType}'`,
            'INVALID_FILE_MAGIC_BYTES'
          );
        }

        fs.mkdirSync(kycCaptainRoot, { recursive: true });
        const targetPath = path.resolve(kycCaptainRoot, fileName);
        if (!targetPath.startsWith(kycCaptainRoot + path.sep)) {
          throw badRequest('Invalid upload path', 'INVALID_PATH');
        }
        fs.writeFileSync(targetPath, buffer);
      }

      const doc = withTransaction(ctx.db, () => {
        const existing = ctx.db
          .prepare('SELECT id FROM captain_kyc_docs WHERE captain_id = ? AND doc_type = ?')
          .get(captainId, body.docType) as { id: string } | undefined;

        const docId = existing?.id ?? crypto.randomUUID();

        if (existing) {
          ctx.db
            .prepare(
              `UPDATE captain_kyc_docs
               SET doc_number = COALESCE(?, doc_number),
                   file_key = ?, mime_type = ?, status = 'pending',
                   rejection_reason = NULL, expires_at = COALESCE(?, expires_at),
                   updated_at = ?
               WHERE id = ?`
            )
            .run(
              body.docNumber ?? null,
              storedFileKey,
              body.mimeType,
              body.expiresAt ?? null,
              now,
              docId
            );
        } else {
          ctx.db
            .prepare(
              `INSERT INTO captain_kyc_docs (
                id, captain_id, doc_type, doc_number, file_key, mime_type,
                status, expires_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
            )
            .run(
              docId,
              captainId,
              body.docType,
              body.docNumber ?? null,
              storedFileKey,
              body.mimeType,
              body.expiresAt ?? null,
              now,
              now
            );
        }

        const currentStatus = String(captainRow.kyc_status);
        const replacingCriticalWhileApproved =
          currentStatus === 'approved' && CRITICAL_KYC_DOCS.has(body.docType);

        const uploadedTypeRows = ctx.db
          .prepare('SELECT doc_type FROM captain_kyc_docs WHERE captain_id = ?')
          .all(captainId) as Array<{ doc_type: string }>;
        const uploadedSet = new Set(uploadedTypeRows.map((r) => r.doc_type));
        const allRequiredPresent = REQUIRED_KYC_DOC_TYPES.every((reqType) =>
          uploadedSet.has(reqType)
        );

        if (replacingCriticalWhileApproved) {
          ctx.db
            .prepare(
              `UPDATE captains
               SET kyc_status = 'under_review', is_online = 0, approved_by = NULL, approved_at = NULL, updated_at = ?
               WHERE id = ?`
            )
            .run(now, captainId);
        } else if (
          (currentStatus === 'pending' || currentStatus === 'rejected') &&
          allRequiredPresent
        ) {
          ctx.db
            .prepare(
              `UPDATE captains SET kyc_status = 'under_review', updated_at = ? WHERE id = ?`
            )
            .run(now, captainId);
        }

        const saved = ctx.db
          .prepare('SELECT * FROM captain_kyc_docs WHERE id = ?')
          .get(docId) as Record<string, unknown>;
        return mapKycDoc(saved);
      });

      await ctx.cache.delPrefix('admin:dashboard:');
      sendSuccess(res, doc, 201, 'KYC document uploaded');
    })
  );

  router.get(
    '/captain/kyc',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const user = req.authUser!;
      const captainRow = ctx.db
        .prepare('SELECT * FROM captains WHERE user_id = ?')
        .get(user.id) as Record<string, unknown> | undefined;
      if (!captainRow) {
        throw notFound('Captain profile not found');
      }

      const docsRows = ctx.db
        .prepare('SELECT * FROM captain_kyc_docs WHERE captain_id = ? ORDER BY created_at DESC')
        .all(String(captainRow.id)) as Record<string, unknown>[];
      const docs = docsRows.map(mapKycDoc);
      const uploadedSet = new Set(docs.map((d) => d.docType));
      const missingDocs = REQUIRED_KYC_DOC_TYPES.filter((reqType) => !uploadedSet.has(reqType));

      sendSuccess(res, {
        captainId: String(captainRow.id),
        kycStatus: String(captainRow.kyc_status),
        kycRejectionReason: captainRow.kyc_rejection_reason
          ? String(captainRow.kyc_rejection_reason)
          : null,
        requiredDocTypes: [...REQUIRED_KYC_DOC_TYPES],
        missingDocTypes: missingDocs,
        allRequiredUploaded: missingDocs.length === 0,
        docs,
      });
    })
  );

  router.post(
    '/captain/kyc/submit',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const now = nowIso();
      const captainRow = ctx.db
        .prepare('SELECT * FROM captains WHERE user_id = ?')
        .get(user.id) as Record<string, unknown> | undefined;
      if (!captainRow) {
        throw notFound('Captain profile not found');
      }

      const docsRows = ctx.db
        .prepare('SELECT * FROM captain_kyc_docs WHERE captain_id = ?')
        .all(String(captainRow.id)) as Record<string, unknown>[];
      const docs = docsRows.map(mapKycDoc);
      const uploadedSet = new Set(docs.map((d) => d.docType));
      const missingDocs = REQUIRED_KYC_DOC_TYPES.filter((reqType) => !uploadedSet.has(reqType));

      if (missingDocs.length > 0) {
        throw badRequest(
          `Upload all required KYC documents first. Missing: ${missingDocs.join(', ')}`,
          'INCOMPLETE_KYC_DOCUMENTS',
          { missingDocs }
        );
      }

      if (String(captainRow.kyc_status) !== 'approved') {
        ctx.db
          .prepare(
            `UPDATE captains SET kyc_status = 'under_review', updated_at = ? WHERE id = ?`
          )
          .run(now, String(captainRow.id));
      }

      await ctx.cache.delPrefix('admin:dashboard:');
      const fresh = ctx.db
        .prepare('SELECT * FROM captains WHERE id = ?')
        .get(String(captainRow.id)) as Record<string, unknown>;

      sendSuccess(
        res,
        {
          submitted: true,
          captain: mapCaptainProfile(fresh),
          docs,
        },
        200,
        'All KYC documents submitted for Admin verification'
      );
    })
  );

  router.get(
    '/captain/kyc/:docId/file',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const user = req.authUser!;
      const docId = parseSchema(z.string().uuid(), req.params.docId);

      const docRow = ctx.db
        .prepare(
          `SELECT d.*, c.user_id as captain_user_id
           FROM captain_kyc_docs d
           JOIN captains c ON c.id = d.captain_id
           WHERE d.id = ? LIMIT 1`
        )
        .get(docId) as
        | { id: string; file_key: string; mime_type: string; captain_user_id: string }
        | undefined;

      if (!docRow) {
        throw notFound('KYC document not found');
      }

      const isAdmin = user.role === 'admin' || user.role === 'super_admin';
      if (!isAdmin && docRow.captain_user_id !== user.id) {
        throw forbidden('Not authorized to access this KYC document');
      }

      const uploadRoot = path.resolve(ctx.config.uploadDir);
      const targetPath = path.resolve(uploadRoot, docRow.file_key);
      if (!targetPath.startsWith(uploadRoot + path.sep) || !fs.existsSync(targetPath)) {
        throw notFound('KYC document file not stored locally');
      }

      res.setHeader('Content-Type', docRow.mime_type);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(targetPath);
    })
  );

  router.post(
    '/captain/online-toggle',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const body = parseSchema(onlineToggleSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      const captainRow = ctx.db
        .prepare('SELECT * FROM captains WHERE user_id = ?')
        .get(user.id) as Record<string, unknown> | undefined;

      if (!captainRow) {
        throw notFound('Captain profile not found');
      }

      if (body.isOnline && String(captainRow.kyc_status) !== 'approved') {
        throw forbidden(
          `Cannot go online while KYC status is '${String(captainRow.kyc_status)}'`,
          'KYC_NOT_APPROVED'
        );
      }

      const cashInHand = roundMoney(Number(captainRow.cash_in_hand ?? 0));
      if (body.isOnline && cashInHand >= 1000) {
        throw forbidden(
          `Cash limit ₹1,000 reached (₹${cashInHand.toFixed(0)} in hand). Please deposit cash with Ekride Admin to unlock your ID.`,
          'CASH_LIMIT_EXCEEDED'
        );
      }

      ctx.db
        .prepare(
          `UPDATE captains
           SET is_online = ?,
               current_lat = COALESCE(?, current_lat),
               current_lng = COALESCE(?, current_lng),
               city = COALESCE(?, city),
               last_location_at = COALESCE(?, last_location_at),
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          body.isOnline ? 1 : 0,
          body.lat ?? null,
          body.lng ?? null,
          body.city ?? null,
          body.lat !== undefined ? now : null,
          now,
          String(captainRow.id)
        );

      const updated = ctx.db
        .prepare('SELECT * FROM captains WHERE id = ?')
        .get(String(captainRow.id)) as Record<string, unknown>;

      sendSuccess(
        res,
        mapCaptainProfile(updated),
        200,
        body.isOnline ? 'Captain is now online' : 'Captain is now offline'
      );
    })
  );

  router.get(
    '/captain/earnings',
    requireAuth('captain', 'admin', 'super_admin'),
    asyncHandler((req, res) => {
      const user = req.authUser!;
      const captainRow = ctx.db
        .prepare('SELECT * FROM captains WHERE user_id = ?')
        .get(user.id) as Record<string, unknown> | undefined;

      if (!captainRow) {
        throw notFound('Captain profile not found');
      }

      const captain = mapCaptainProfile(captainRow);
      ensureWallet(ctx.db, user.id);

      const walletRow = ctx.db
        .prepare('SELECT * FROM wallets WHERE user_id = ?')
        .get(user.id) as Record<string, unknown>;

      const todayStart = new Date();
      todayStart.setUTCHours(0, 0, 0, 0);
      const weekStart = new Date(Date.now() - 7 * 86400_000).toISOString();

      const totals = ctx.db
        .prepare(
          `SELECT
             COUNT(*) as completed_count,
             COALESCE(SUM(COALESCE(final_fare, estimated_fare)), 0) as gross_total
           FROM bookings
           WHERE captain_id = ? AND status = 'completed'`
        )
        .get(captain.id) as { completed_count: number; gross_total: number };

      const todayStats = ctx.db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM wallet_transactions
           WHERE wallet_id = ? AND category = 'trip_earning' AND created_at >= ?`
        )
        .get(String(walletRow.id), todayStart.toISOString()) as { total: number };

      const weekStats = ctx.db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM wallet_transactions
           WHERE wallet_id = ? AND category = 'trip_earning' AND created_at >= ?`
        )
        .get(String(walletRow.id), weekStart) as { total: number };

      const allTimeEarningStats = ctx.db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM wallet_transactions
           WHERE wallet_id = ? AND category = 'trip_earning'`
        )
        .get(String(walletRow.id)) as { total: number };

      const recentTrips = ctx.db
        .prepare(
          `SELECT id, booking_code, service_type, vehicle_type, pickup_address, drop_address,
                  estimated_distance_km, final_fare, estimated_fare, completed_at
           FROM bookings
           WHERE captain_id = ? AND status = 'completed'
           ORDER BY completed_at DESC
           LIMIT 15`
        )
        .all(captain.id) as Record<string, unknown>[];

      const txRows = ctx.db
        .prepare(
          `SELECT * FROM wallet_transactions
           WHERE wallet_id = ?
           ORDER BY created_at DESC
           LIMIT 20`
        )
        .all(String(walletRow.id)) as Record<string, unknown>[];

      const cashInHand = roundMoney(Number(captainRow.cash_in_hand ?? 0));

      sendSuccess(res, {
        captain,
        wallet: mapWallet(walletRow),
        summary: {
          totalTrips: captain.totalTrips,
          completedBookingsCount: totals.completed_count,
          grossRideVolume: roundMoney(totals.gross_total),
          todayEarnings: roundMoney(todayStats.total),
          weekEarnings: roundMoney(weekStats.total),
          totalEarnings: roundMoney(allTimeEarningStats.total),
          cashInHand,
          cashLimit: 1000,
          cashLimitBlocked: cashInHand >= 1000,
          ratingAvg: captain.ratingAvg,
          currency: 'INR',
        },
        recentTrips: recentTrips.map((t) => ({
          id: String(t.id),
          bookingCode: String(t.booking_code),
          serviceType: String(t.service_type),
          vehicleType: String(t.vehicle_type),
          pickupAddress: String(t.pickup_address),
          dropAddress: String(t.drop_address),
          distanceKm: Number(t.estimated_distance_km),
          fare: Number(t.final_fare ?? t.estimated_fare),
          completedAt: t.completed_at ? String(t.completed_at) : null,
        })),
        transactions: txRows.map(mapWalletTransaction),
      });
    })
  );

  return router;
}
