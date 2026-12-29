import { Router } from 'express';
import type { HealthCheckResponse } from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso } from '../db';

export function createHealthRouter(ctx: AppContext): Router {
  const router = Router();

  const handler = (_req: import('express').Request, res: import('express').Response): void => {
    let dbUp = false;
    try {
      const row = ctx.db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
      dbUp = row?.ok === 1;
    } catch {
      dbUp = false;
    }

    const payload: HealthCheckResponse & { cacheMode: string } = {
      status: dbUp ? 'ok' : 'degraded',
      service: '@ekride/api',
      timestamp: nowIso(),
      uptimeSeconds: Math.floor(process.uptime()),
      cacheMode: ctx.cache.getMode(),
      dependencies: {
        database: dbUp ? 'up' : 'down',
        cache: 'up',
        telemetry: 'up',
        storage: 'local',
      },
    };

    res.status(dbUp ? 200 : 503).json(payload);
  };

  router.get('/health', handler);
  router.get('/api/health', handler);

  return router;
}
