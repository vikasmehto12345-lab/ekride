import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { nowIso } from '../db';
import {
  asyncHandler,
  notFound,
  parseSchema,
  sendSuccess,
} from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { logAdminAudit } from '../services/zoneService';

export interface StickerAdRecord {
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

export function mapStickerAd(row: Record<string, unknown>): StickerAdRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    subtitle: row.subtitle ? String(row.subtitle) : null,
    badgeText: String(row.badge_text ?? 'PROMO'),
    promoCode: row.promo_code ? String(row.promo_code) : null,
    targetAudience: String(row.target_audience ?? 'all') as 'customer' | 'captain' | 'all',
    city: row.city ? String(row.city) : null,
    bgColor: String(row.bg_color ?? '#1E3A8A'),
    textColor: String(row.text_color ?? '#FFFFFF'),
    imageUrl: row.image_url ? String(row.image_url) : null,
    ctaLabel: row.cta_label ? String(row.cta_label) : null,
    ctaUrl: row.cta_url ? String(row.cta_url) : null,
    priority: Number(row.priority ?? 10),
    isActive: Number(row.is_active) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const upsertAdSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(3).max(120),
  subtitle: z.string().trim().max(240).nullable().optional(),
  badgeText: z.string().trim().min(1).max(30).default('PROMO'),
  promoCode: z.string().trim().max(32).nullable().optional(),
  targetAudience: z.enum(['customer', 'captain', 'all']).default('all'),
  city: z.string().trim().max(80).nullable().optional(),
  bgColor: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).default('#1E3A8A'),
  textColor: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).default('#FFFFFF'),
  imageUrl: z.string().trim().url().nullable().optional().or(z.literal('')),
  ctaLabel: z.string().trim().max(40).nullable().optional(),
  ctaUrl: z.string().trim().url().nullable().optional().or(z.literal('')),
  priority: z.number().int().min(0).max(1000).default(50),
  isActive: z.boolean().default(true),
});

export function createAdsRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAdmin = createRequireAuth(ctx)('admin', 'super_admin');

  const lookupAdminEmail = (id: string): string | null =>
    (
      ctx.db.prepare('SELECT email FROM users WHERE id = ?').get(id) as
        | { email?: string | null }
        | undefined
    )?.email ?? null;

  router.get(
    '/ads/active',
    asyncHandler(async (req, res) => {
      const audienceRaw =
        typeof req.query.audience === 'string' ? req.query.audience.trim().toLowerCase() : 'all';
      const audience =
        audienceRaw === 'customer' || audienceRaw === 'captain' ? audienceRaw : 'all';
      const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';

      const cacheKey = `ads:active:${audience}:${city.toLowerCase() || 'any'}`;
      const cached = await ctx.cache.getJson<StickerAdRecord[]>(cacheKey);
      if (cached) {
        sendSuccess(res, cached);
        return;
      }

      const rows = ctx.db
        .prepare(
          `SELECT * FROM sticker_ads
           WHERE is_active = 1
             AND (? = 'all' OR target_audience = 'all' OR target_audience = ?)
             AND (? = '' OR city IS NULL OR LOWER(city) = LOWER(?))
           ORDER BY priority DESC, updated_at DESC
           LIMIT 20`
        )
        .all(audience, audience, city, city) as Record<string, unknown>[];

      const ads = rows.map(mapStickerAd);
      await ctx.cache.setJson(cacheKey, ads, 60);
      sendSuccess(res, ads);
    })
  );

  router.get(
    '/admin/ads',
    requireAdmin,
    asyncHandler((_req, res) => {
      const rows = ctx.db
        .prepare('SELECT * FROM sticker_ads ORDER BY priority DESC, updated_at DESC')
        .all() as Record<string, unknown>[];
      sendSuccess(res, rows.map(mapStickerAd));
    })
  );

  router.post(
    '/admin/ads/upsert',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const body = parseSchema(upsertAdSchema, req.body);
      const now = nowIso();
      const cleanImageUrl = body.imageUrl && body.imageUrl.trim() !== '' ? body.imageUrl.trim() : null;
      const cleanCtaUrl = body.ctaUrl && body.ctaUrl.trim() !== '' ? body.ctaUrl.trim() : null;
      const cleanPromo = body.promoCode && body.promoCode.trim() !== '' ? body.promoCode.trim().toUpperCase() : null;
      const cleanCity = body.city && body.city.trim() !== '' ? body.city.trim() : null;

      let savedId = body.id;
      if (savedId) {
        const existing = ctx.db.prepare('SELECT id FROM sticker_ads WHERE id = ?').get(savedId);
        if (!existing) {
          throw notFound('Sticker ad not found');
        }
        ctx.db
          .prepare(
            `UPDATE sticker_ads
             SET title = ?, subtitle = ?, badge_text = ?, promo_code = ?,
                 target_audience = ?, city = ?, bg_color = ?, text_color = ?,
                 image_url = ?, cta_label = ?, cta_url = ?, priority = ?,
                 is_active = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            body.title,
            body.subtitle ?? null,
            body.badgeText,
            cleanPromo,
            body.targetAudience,
            cleanCity,
            body.bgColor,
            body.textColor,
            cleanImageUrl,
            body.ctaLabel ?? null,
            cleanCtaUrl,
            body.priority,
            body.isActive ? 1 : 0,
            now,
            savedId
          );
      } else {
        savedId = crypto.randomUUID();
        ctx.db
          .prepare(
            `INSERT INTO sticker_ads (
              id, title, subtitle, badge_text, promo_code, target_audience,
              city, bg_color, text_color, image_url, cta_label, cta_url,
              priority, is_active, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            savedId,
            body.title,
            body.subtitle ?? null,
            body.badgeText,
            cleanPromo,
            body.targetAudience,
            cleanCity,
            body.bgColor,
            body.textColor,
            cleanImageUrl,
            body.ctaLabel ?? null,
            cleanCtaUrl,
            body.priority,
            body.isActive ? 1 : 0,
            req.authUser!.id,
            now,
            now
          );
      }

      const fresh = ctx.db
        .prepare('SELECT * FROM sticker_ads WHERE id = ?')
        .get(savedId) as Record<string, unknown>;
      const ad = mapStickerAd(fresh);

      logAdminAudit(ctx.db, {
        adminId: req.authUser!.id,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'sticker_ad_upserted',
        targetType: 'sticker_ad',
        targetId: ad.id,
        city: ad.city,
        details: { title: ad.title, targetAudience: ad.targetAudience, isActive: ad.isActive },
        ipAddress: req.ip,
      });
      await ctx.cache.delPrefix('ads:');
      await ctx.cache.delPrefix('admin:dashboard:');

      sendSuccess(res, ad, 200, 'Sticker ad saved');
    })
  );

  router.post(
    '/admin/ads/toggle',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const toggleSchema = z.object({
        id: z.string().uuid(),
        isActive: z.boolean(),
      });
      const body = parseSchema(toggleSchema, req.body);
      const existing = ctx.db
        .prepare('SELECT id FROM sticker_ads WHERE id = ?')
        .get(body.id) as { id: string } | undefined;
      if (!existing) {
        throw notFound('Sticker ad not found');
      }

      ctx.db
        .prepare('UPDATE sticker_ads SET is_active = ?, updated_at = ? WHERE id = ?')
        .run(body.isActive ? 1 : 0, nowIso(), body.id);

      const fresh = ctx.db
        .prepare('SELECT * FROM sticker_ads WHERE id = ?')
        .get(body.id) as Record<string, unknown>;
      const ad = mapStickerAd(fresh);

      logAdminAudit(ctx.db, {
        adminId: req.authUser!.id,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'sticker_ad_toggled',
        targetType: 'sticker_ad',
        targetId: ad.id,
        details: { isActive: ad.isActive },
        ipAddress: req.ip,
      });
      await ctx.cache.delPrefix('ads:');
      await ctx.cache.delPrefix('admin:dashboard:');

      sendSuccess(res, ad, 200, ad.isActive ? 'Sticker ad turned ON' : 'Sticker ad paused');
    })
  );

  router.delete(
    '/admin/ads/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = parseSchema(z.string().uuid(), req.params.id);
      const existing = ctx.db
        .prepare('SELECT id, title FROM sticker_ads WHERE id = ?')
        .get(id) as { id: string; title: string } | undefined;
      if (!existing) {
        throw notFound('Sticker ad not found');
      }

      ctx.db.prepare('DELETE FROM sticker_ads WHERE id = ?').run(id);
      logAdminAudit(ctx.db, {
        adminId: req.authUser!.id,
        adminEmail: lookupAdminEmail(req.authUser!.id),
        action: 'sticker_ad_deleted',
        targetType: 'sticker_ad',
        targetId: id,
        details: { title: existing.title },
        ipAddress: req.ip,
      });
      await ctx.cache.delPrefix('ads:');
      await ctx.cache.delPrefix('admin:dashboard:');

      sendSuccess(res, { deleted: true, id }, 200, 'Sticker ad deleted');
    })
  );

  return router;
}
