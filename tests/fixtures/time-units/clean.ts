// Clean time-unit cases (zero false positives)
declare const redis: {
  setex(key: string, ttl: number, value: string): Promise<void>;
  set(key: string, value: string, mode: string, ttl: number): Promise<void>;
};
declare function secondsToMs(s: number): number;
declare function toSeconds(ms: number): number;

export function cleanTimeCases(
  retrySeconds: number,
  pollMinutes: number,
  ttlMs: number,
  delayMs: number,
  timeoutMs: number,
) {
  // 1. Explicit * 1000
  setTimeout(() => {}, retrySeconds * 1000);

  // 2. Explicit * 60_000
  setInterval(() => {}, pollMinutes * 60_000);

  // 3. Conversion helper wrapper
  setTimeout(() => {}, secondsToMs(retrySeconds));

  // 4. Date.now() + ms
  const expiresAt = Date.now() + retrySeconds * 1000;

  // 5. Redis setex with explicit / 1000 or helper
  redis.setex("session", Math.floor(ttlMs / 1000), "ok");
  redis.set("cache", "val", "EX", toSeconds(ttlMs));

  // 6. Same-unit comparison + loop counter `s` ignored
  const isExpired = delayMs > timeoutMs;
  for (let s = 0; s < 5; s++) {
    setTimeout(() => {}, 100);
  }

  return { expiresAt, isExpired };
}
