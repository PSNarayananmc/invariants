// Server route file with clean timezone handling
export async function GET() {
  // 1. UTC methods on date-only ISO string
  const start = new Date("2026-12-01");
  const day = start.getUTCDate();
  const month = start.getUTCMonth();

  // 2. Explicit timeZone option
  const label = start.toLocaleDateString("en-US", { timeZone: "UTC" });
  const formatted = start.toLocaleString("en-US", { timeZone: "America/New_York" });
  const timeLabel = start.toLocaleTimeString("en-GB", { timeZone: "UTC" });

  // 3. ISO string output
  const iso = start.toISOString();

  // 4. Full timestamp with Z offset
  const exact = new Date("2026-12-01T00:00:00Z");
  const year = exact.getUTCFullYear();

  return { day, month, label, formatted, timeLabel, iso, year };
}
