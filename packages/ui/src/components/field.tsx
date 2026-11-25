import { Label as LabelPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/utils';

export function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive.Root>) {
  return <LabelPrimitive.Root className={cn('text-label text-fg', className)} {...props} />;
}

type FieldProps = {
  id: string;
  label: ReactNode;
  /** Shown beside the label, for example "Optional". */
  aside?: ReactNode;
  hint?: ReactNode;
  /** Names the problem and how to fix it. Replaces the hint while shown. */
  error?: string | null;
  className?: string;
  children: ReactNode;
};

/** A label, its control, and one caption below: the hint, or the error when there is one. */
export function Field({ id, label, aside, hint, error, className, children }: FieldProps) {
  const caption = error ?? hint;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id}>{label}</Label>
        {aside && <span className="text-caption text-fg-tertiary">{aside}</span>}
      </div>
      {children}
      {caption && (
        <p
          id={`${id}-caption`}
          className={cn('text-caption [overflow-wrap:anywhere]', error ? 'text-fg' : 'text-fg-tertiary')}
        >
          {error && <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />}
          {caption}
        </p>
      )}
    </div>
  );
}
