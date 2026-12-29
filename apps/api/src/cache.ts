import Redis from 'ioredis';

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

export interface AppCache {
  getJson<T>(key: string): Promise<T | null>;
  setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  delPrefix(prefix: string): Promise<void>;
  getMode(): 'redis+memory' | 'memory';
  close(): Promise<void>;
}

const MAX_MEMORY_ENTRIES = 1000;

export function createAppCache(redisUrl = process.env.REDIS_URL?.trim()): AppCache {
  const memory = new Map<string, MemoryEntry>();
  let redis: Redis | null = null;
  let redisHealthy = false;

  if (redisUrl) {
    try {
      redis = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 1500,
        enableReadyCheck: true,
      });
      redis.on('ready', () => {
        redisHealthy = true;
      });
      redis.on('error', () => {
        redisHealthy = false;
      });
      redis.on('end', () => {
        redisHealthy = false;
      });
      void redis.connect().catch(() => {
        redisHealthy = false;
      });
    } catch {
      redis = null;
      redisHealthy = false;
    }
  }

  function pruneIfNeeded(): void {
    if (memory.size < MAX_MEMORY_ENTRIES) return;
    const now = Date.now();
    for (const [k, entry] of memory.entries()) {
      if (entry.expiresAt <= now) {
        memory.delete(k);
      }
    }
    if (memory.size >= MAX_MEMORY_ENTRIES) {
      const oldestKey = memory.keys().next().value;
      if (oldestKey) memory.delete(oldestKey);
    }
  }

  return {
    async getJson<T>(key: string): Promise<T | null> {
      const now = Date.now();
      const memEntry = memory.get(key);
      if (memEntry) {
        if (memEntry.expiresAt > now) {
          try {
            return JSON.parse(memEntry.value) as T;
          } catch {
            memory.delete(key);
          }
        } else {
          memory.delete(key);
        }
      }

      if (redis && redisHealthy) {
        try {
          const raw = await redis.get(key);
          if (raw) {
            pruneIfNeeded();
            memory.set(key, { value: raw, expiresAt: now + 5_000 });
            return JSON.parse(raw) as T;
          }
        } catch {
          // fallback cleanly
        }
      }

      return null;
    },

    async setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
      const safeTtl = Math.max(1, Math.floor(ttlSeconds));
      const serialized = JSON.stringify(value);
      pruneIfNeeded();
      memory.set(key, {
        value: serialized,
        expiresAt: Date.now() + safeTtl * 1000,
      });

      if (redis && redisHealthy) {
        try {
          await redis.set(key, serialized, 'EX', safeTtl);
        } catch {
          // non-fatal
        }
      }
    },

    async del(key: string): Promise<void> {
      memory.delete(key);
      if (redis && redisHealthy) {
        try {
          await redis.del(key);
        } catch {
          // non-fatal
        }
      }
    },

    async delPrefix(prefix: string): Promise<void> {
      for (const k of memory.keys()) {
        if (k.startsWith(prefix)) {
          memory.delete(k);
        }
      }
      if (redis && redisHealthy) {
        try {
          const keys = await redis.keys(`${prefix}*`);
          if (keys.length > 0) {
            await redis.del(...keys);
          }
        } catch {
          // non-fatal
        }
      }
    },

    getMode(): 'redis+memory' | 'memory' {
      return redis && redisHealthy ? 'redis+memory' : 'memory';
    },

    async close(): Promise<void> {
      memory.clear();
      if (redis) {
        try {
          await redis.quit();
        } catch {
          redis.disconnect();
        }
      }
    },
  };
}
