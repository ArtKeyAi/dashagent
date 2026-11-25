import { RotateCw, ServerOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingButton } from '@/components/ui/spinner';
import type { useServiceRunning } from '@/lib/data';

/** A page that works through the background service, while it's stopped: why, its last error, and Restart. */
export function ServiceDown({ service, children }: { service: ReturnType<typeof useServiceRunning>; children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center pb-16">
      <EmptyState
        icon={ServerOff}
        title="The background service isn't running"
        action={
          <LoadingButton variant="primary" onClick={service.restart} loading={service.restarting}>
            <RotateCw strokeWidth={1.75} aria-hidden />
            Restart service
          </LoadingButton>
        }
      >
        {children}
        {service.error && <span className="mt-2 block text-caption text-fg-tertiary">{service.error}</span>}
      </EmptyState>
    </div>
  );
}
