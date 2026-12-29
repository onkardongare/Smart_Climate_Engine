export interface CacheClient {
  get(key: string): Promise<string | null>;
  setex(key: string, ttlSeconds: number, value: string): Promise<unknown>;
}

export interface CacheConnector {
  connect(): Promise<unknown>;
}

export interface CachePinger {
  ping(): Promise<unknown>;
}

export interface CacheDeleter {
  del(key: string): Promise<unknown>;
}

export interface CacheLogger {
  warn(obj: object, msg: string): void;
}

export const DEFAULT_CACHE_TIMEOUT_MS = 250;

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Cache operation timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });

  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function getCached(
  client: CacheClient,
  key: string,
  logger: CacheLogger,
  timeoutMs: number = DEFAULT_CACHE_TIMEOUT_MS,
): Promise<string | null> {
  try {
    return await withTimeout(client.get(key), timeoutMs);
  } catch (err) {
    logger.warn({ err, cacheKey: key }, "Cache read failed, falling back to database");
    return null;
  }
}

export async function setCached(
  client: CacheClient,
  key: string,
  ttlSeconds: number,
  value: string,
  logger: CacheLogger,
  timeoutMs: number = DEFAULT_CACHE_TIMEOUT_MS,
): Promise<void> {
  try {
    await withTimeout(client.setex(key, ttlSeconds, value), timeoutMs);
  } catch (err) {
    logger.warn({ err, cacheKey: key }, "Cache write failed, continuing without caching");
  }
}

export async function deleteCached(
  client: CacheDeleter,
  key: string,
  logger: CacheLogger,
  timeoutMs: number = DEFAULT_CACHE_TIMEOUT_MS,
): Promise<boolean> {
  try {
    await withTimeout(client.del(key), timeoutMs);
    return true;
  } catch (err) {
    logger.warn(
      { err, cacheKey: key },
      "Cache invalidation failed; cached entry may remain stale until TTL expires",
    );
    return false;
  }
}

export function parseCachedJson<T>(
  raw: string,
  key: string,
  logger: CacheLogger,
  isValid?: (value: unknown) => value is T,
): T | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isValid && !isValid(parsed)) {
      logger.warn({ cacheKey: key }, "Malformed cached payload shape, falling back to database");
      return null;
    }
    return parsed as T;
  } catch (err) {
    logger.warn({ err, cacheKey: key }, "Malformed cached JSON, falling back to database");
    return null;
  }
}

export const DEFAULT_CACHE_CONNECT_TIMEOUT_MS = 2000;

export async function connectCacheSafely(
  client: CacheConnector,
  logger: CacheLogger,
  timeoutMs: number = DEFAULT_CACHE_CONNECT_TIMEOUT_MS,
): Promise<boolean> {
  try {
    await withTimeout(client.connect(), timeoutMs);
    return true;
  } catch (err) {
    logger.warn(
      { err },
      "Cache unavailable at startup, continuing without cache; reconnect will continue in the background",
    );
    return false;
  }
}

export async function pingCacheSafely(
  client: CachePinger,
  timeoutMs: number = DEFAULT_CACHE_TIMEOUT_MS,
): Promise<boolean> {
  try {
    await withTimeout(client.ping(), timeoutMs);
    return true;
  } catch {
    return false;
  }
}