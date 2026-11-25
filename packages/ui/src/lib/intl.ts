const integer = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const weekdayTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const dayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function formatCount(value: number): string {
  return integer.format(value);
}

/** "1 tool", "26 tools". */
export function plural(count: number, one: string, many: string): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

/** Megabytes with one decimal: "38.4 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${integer.format(Math.ceil(bytes / 1024))} KB`;
  return `${oneDecimal.format(bytes / (1024 * 1024))} MB`;
}

/** Small amounts keep four decimals, so a test run's cost isn't shown as $0.00. */
export function formatUsd(value: number): string {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: value > 0 && value < 0.1 ? 4 : 2,
  }).format(value);
}

/** "just now", "5 minutes ago", "yesterday", then a date after a week. */
export function formatAgo(timestamp: number, now = Date.now()): string {
  const seconds = Math.round((timestamp - now) / 1000);
  const abs = Math.abs(seconds);
  if (timestamp <= 0) return 'never';
  if (abs < 45) return 'just now';
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), 'hour');
  if (abs < 7 * 86400) return relative.format(Math.round(seconds / 86400), 'day');
  return `on ${dayMonth.format(timestamp)}`;
}

/** When a usage window resets: "Resets in 2h 14m" within a day, "Resets Mon 09:00" within a week, else a date. */
export function formatReset(resetsAt: number | null, now = Date.now()): string | null {
  if (resetsAt === null) return null;
  const ms = resetsAt - now;
  if (ms <= 60_000) return 'Resets in a moment';
  if (ms < 86_400_000) return `Resets in ${hoursMinutes(ms)}`;
  if (ms < 7 * 86_400_000) return `Resets ${weekdayTime.format(resetsAt)}`;
  return `Resets ${dayMonth.format(resetsAt)}`;
}

/** "47m", "2h 14m": reset times don't need seconds. */
function hoursMinutes(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}
