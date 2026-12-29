import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { loadConfig, type AppConfig } from './config';
import type { AppContext, DispatchOfferRecord, WsTicketRecord } from './context';
import { createDatabase } from './db';
import { AppError, errorHandler } from './errors';
import { createAdminRouter } from './routes/admin';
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
import { seedDatabase } from './seed';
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

export function createApp(options: CreateAppOptions = {}): CreatedApp {
  const config = options.config ?? loadConfig();
  const db = options.db ?? createDatabase(options.dbPath ?? config.sqliteDbPath);

  const shouldSeed =
    options.seed !== undefined
      ? options.seed
      : !config.isStrictNonDev || process.env.ALLOW_SEED === 'true';

  if (shouldSeed) {
    seedDatabase(db);
  }

  const { hub, attachToServer } = createTrackingHub();
  const context: AppContext = {
    db,
    config,
    trackingHub: hub,
    dispatchOffers: new Map<string, DispatchOfferRecord>(),
    wsTickets: new Map<string, WsTicketRecord>(),
  };

  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1') {
    app.set('trust proxy', 1);
  }

  app.use(helmet());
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

  const defaultJsonParser = express.json({ limit: '100kb' });
  app.use((req, res, next) => {
    if (req.path === '/captain/kyc/upload') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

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
