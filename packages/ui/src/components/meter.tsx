import { cn } from '../lib/utils';

/**
 * A quiet 4px bar. The fill is grey: it only turns red when `failed` (a limit reached, a download that broke).
 * `value` is 0–1, or null for progress with no known total.
 */
export function Meter({
  value,
  failed = false,
  label,
  className,
}: {
  value: number | null;
  failed?: boolean;
  label: string;
  className?: string;
}) {
  const clamped = value === null ? null : Math.min(1, Math.max(0, value));
  return (
    <span
      role={value === null ? 'progressbar' : 'meter'}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped === null ? undefined : Math.round(clamped * 100)}
      className={cn('relative block h-1 overflow-hidden rounded-[1px] bg-bg-emphasis', className)}
    >
      {clamped === null ? (
        <span className="indeterminate absolute inset-y-0 left-0 w-[30%] bg-fg-tertiary" />
      ) : (
        <span
          className={cn('meter-fill absolute inset-0', failed ? 'bg-status-failed' : 'bg-fg-tertiary')}
          style={{ transform: `scaleX(${clamped})` }}
        />
      )}
    </span>
  );
}
