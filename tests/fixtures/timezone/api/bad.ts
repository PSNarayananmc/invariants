// Server route file with intentionally buggy timezone handling
export async function GET() {
  // 1. Naive date-only ISO string with local getDate()
  const start = new Date("2026-12-01");
  const day = start.getDate();

  // 2. Inline new Date("YYYY-MM-DD").getMonth()
  const month = new Date("2026-06-15").getMonth();

  // 3. Inline new Date("YYYY-MM-DD").setHours()
  const shifted = new Date("2026-01-10").setHours(0, 0, 0, 0);

  // 4. toLocaleDateString() with no timeZone
  const label = start.toLocaleDateString();

  // 5. toLocaleString() with no timeZone
  const createdAt = new Date();
  const formatted = createdAt.toLocaleString();

  // 6. toLocaleTimeString() with no timeZone
  const timeLabel = createdAt.toLocaleTimeString("en-US");

  return { day, month, shifted, label, formatted, timeLabel };
}
