import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { createAppCache } from './cache';
import { loadConfig, type AppConfig } from './config';
import type { AppContext, DispatchOfferRecord, WsTicketRecord } from './context';
import { createDatabase } from './db';
import { AppError, errorHandler } from './errors';
import { createAdminRouter } from './routes/admin';
import { createAdsRouter } from './routes/ads';
import { createAuthRouter } from './routes/auth';
import { createBookingsRouter } from './routes/bookings';
import { createCaptainRouter } from './routes/captain';
import { createFareRouter } from './routes/fare';
import { createHealthRouter } from './routes/health';
import { createMatchingRouter } from './routes/matching';
import { createParcelRouter } from './routes/parcel';
import { createPaymentRouter } from './routes/payment';
import { createRatingRouter } from './routes/rating';
import { createSupportRouter } from './routes/support';
import { createTrackingRouter } from './routes/tracking';
import { createTruckRouter } from './routes/truck';
import { createUserRouter } from './routes/user';
import { ensureDefaultCityZones, ensureDefaultStickerAds, seedDatabase } from './seed';
import { createTrackingHub } from './ws/tracking';

export interface CreateAppOptions {
  dbPath?: string;
  db?: DatabaseSync;
  config?: AppConfig;
  seed?: boolean;
}

export interface CreatedApp {
  app: Express;
  context: AppContext;
  attachWebSocket: (server: import('node:http').Server) => import('ws').WebSocketServer;
  close: () => void;
}

const REQUEST_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function sanitizeValue(val: unknown): unknown {
  if (typeof val === 'string') {
    return val.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  }
  if (Array.isArray(val)) {
    return val.map(sanitizeValue);
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = sanitizeValue(v);
    }
    return out;
  }
  return val;
}

export function createApp(options: CreateAppOptions = {}): CreatedApp {
  const config = options.config ?? loadConfig();
  const db = options.db ?? createDatabase(options.dbPath ?? config.sqliteDbPath);
  const cache = createAppCache();

  const shouldSeed =
    options.seed !== undefined
      ? options.seed
      : !config.isStrictNonDev || process.env.ALLOW_SEED === 'true';

  if (shouldSeed) {
    seedDatabase(db);
  } else {
    ensureDefaultCityZones(db);
    ensureDefaultStickerAds(db);
  }

  const { hub, attachToServer } = createTrackingHub();
  const context: AppContext = {
    db,
    config,
    cache,
    trackingHub: hub,
    dispatchOffers: new Map<string, DispatchOfferRecord>(),
    wsTickets: new Map<string, WsTicketRecord>(),
  };

  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1' || config.isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(compression());
  app.use(
    helmet({
      hsts: { maxAge: 31536000, includeSubDomains: true },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    })
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || config.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(
          new AppError(403, 'CORS_FORBIDDEN', `Origin '${origin}' is not permitted by CORS`)
        );
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    })
  );

  app.use((req, res, next) => {
    const rawReqId = req.headers['x-request-id'];
    const reqId =
      typeof rawReqId === 'string' && REQUEST_ID_RE.test(rawReqId)
        ? rawReqId
        : crypto.randomUUID();
    res.setHeader('X-Request-Id', reqId);
    next();
  });

  const defaultJsonParser = express.json({
    limit: '100kb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  });
  app.use((req, res, next) => {
    if (req.path === '/captain/kyc/upload') {
      next();
      return;
    }
    defaultJsonParser(req, res, (err) => {
      if (err) {
        next(err);
        return;
      }
      if (req.body && typeof req.body === 'object') {
        req.body = sanitizeValue(req.body);
      }
      next();
    });
  });

  const sensitiveWindowBuckets = new Map<string, { count: number; resetAt: number }>();
  const sensitiveRouteLimiter: express.RequestHandler = (req, res, next) => {
    const key = `${req.ip || 'unknown'}:${req.path.split('/').slice(0, 3).join('/')}`;
    const nowMs = Date.now();
    const existing = sensitiveWindowBuckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      sensitiveWindowBuckets.set(key, { count: 1, resetAt: nowMs + 60_000 });
      next();
      return;
    }
    if (existing.count >= 120) {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please slow down and try again shortly.',
        },
      });
      return;
    }
    existing.count += 1;
    next();
  };

  app.use('/payments', sensitiveRouteLimiter);
  app.use('/wallet', sensitiveRouteLimiter);
  app.use('/captain/kyc/upload', sensitiveRouteLimiter);
  app.use('/support', sensitiveRouteLimiter);

  app.use(createHealthRouter(context));
  app.use(createAuthRouter(context));
  app.use(createUserRouter(context));
  app.use(createFareRouter(context));
  app.use(createBookingsRouter(context));
  app.use(createMatchingRouter(context));
  app.use(createTrackingRouter(context));
  app.use(createPaymentRouter(context));
  app.use(createParcelRouter(context));
  app.use(createTruckRouter(context));
  app.use(createCaptainRouter(context));
  app.use(createRatingRouter(context));
  app.use(createAdminRouter(context));
  app.use(createAdsRouter(context));
  app.use(createSupportRouter(context));

  app.use((req, _res, next) => {
    next(new AppError(404, 'ROUTE_NOT_FOUND', `Route ${req.method} ${req.path} not found`));
  });

  app.use(errorHandler);

  return {
    app,
    context,
    attachWebSocket: (server) => attachToServer(server, context),
    close: () => {
      void cache.close();
      try {
        if (db.isOpen) {
          db.close();
        }
      } catch {
        // ignore close errors
      }
    },
  };
}
