import { redis } from "./redis";

const DAY_SECONDS = 60 * 60 * 24;

export async function cacheGet<T>(key: string): Promise<T | null> {
  const val = await redis.get<T>(key);
  return val ?? null;
}

export async function cacheSet<T>(key: string, value: T, ttlSeconds = DAY_SECONDS) {
  await redis.set(key, value, { ex: ttlSeconds });
}

export async function cacheWrap<T>(key: string, fn: () => Promise<T>, ttlSeconds = DAY_SECONDS) {
  const cached = await cacheGet<T>(key);
  if (cached) return cached;
  const fresh = await fn();
  await cacheSet(key, fresh, ttlSeconds);
  return fresh;
}