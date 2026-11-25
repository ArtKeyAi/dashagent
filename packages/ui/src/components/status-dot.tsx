import { cn } from '../lib/utils';

export type StatusTone = 'running' | 'waiting' | 'failed' | 'idle';

const toneClass: Record<StatusTone, string> = {
  running: 'bg-status-running',
  waiting: 'bg-status-waiting',
  failed: 'bg-status-failed',
  idle: 'bg-status-idle',
};

const tones = Object.keys(toneClass) as StatusTone[];

/**
 * The 8px status dot (DESIGN.md signature). Each tone is its own layer, so a change cross-fades by opacity.
 * `pulse` adds the running ring; it fades out rather than stopping mid-scale.
 */
export function StatusDot({ tone, pulse = false, className }: { tone: StatusTone; pulse?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cn('relative size-2 shrink-0', className)}>
      <span
        className={cn(
          'absolute inset-0 transition-opacity duration-180 ease-out',
          pulse ? 'opacity-100' : 'opacity-0 [&>span]:[animation-play-state:paused]',
        )}
      >
        <span className="status-ring absolute inset-0 rounded-full bg-status-running" />
      </span>
      {tones.map((t) => (
        <span
          key={t}
          className={cn(
            'absolute inset-0 rounded-full transition-opacity duration-180 ease-out',
            toneClass[t],
            t === tone ? 'opacity-100' : 'opacity-0',
          )}
        />
      ))}
    </span>
  );
}
