// React UI component — timezone-trap must NOT flag browser display formatting
export function DateBadge({ date }: { date: Date }) {
  const start = new Date("2026-12-01");
  const text = date.toLocaleDateString();
  const label = start.toLocaleString();
  return `${text} ${label}`;
}
