// Intentionally buggy time-unit cases (should ALL be flagged)
declare const redis: {
  setex(key: string, ttl: number, value: string): Promise<void>;
  set(key: string, value: string, mode: string, ttl: number): Promise<void>;
};

export function badTimeCases(
  retrySeconds: number,
  pollMinutes: number,
  ttlMs: number,
  delaySec: number,
  timeoutMs: number,
) {
  // 1. Seconds passed directly to setTimeout (expects ms)
  setTimeout(() => {}, retrySeconds);

  // 2. Minutes passed directly to setInterval (expects ms)
  setInterval(() => {}, pollMinutes);

  // 3. Date.now() + seconds
  const expiresAt = Date.now() + retrySeconds;

  // 4. Milliseconds passed to Redis setex (expects sec)
  redis.setex("session", ttlMs, "ok");

  // 5. Milliseconds passed to Redis EX (expects sec)
  redis.set("cache", "val", "EX", ttlMs);

  // 6. Comparing seconds and milliseconds directly
  const isExpired = delaySec > timeoutMs;

  // 7. Assigning seconds to timeoutMs property
  const opts = { timeoutMs: retrySeconds };

  return { expiresAt, isExpired, opts };
}
