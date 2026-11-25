import { AlertDialog as AlertPrimitive, Dialog as DialogPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

// DESIGN.md dialogs: `rounded.lg`, 24px padding, the dialog shadow over a scrim. Centred (not anchored to a trigger),
// 240ms in and 180ms out. `no-drag` keeps clicks on the scrim from dragging the window where it covers the top bar.
const scrimClass = 'scrim no-drag fixed inset-0 z-50 bg-scrim';
const contentClass =
  'dialog no-drag fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100vh-64px)] w-[calc(100vw-64px)] max-w-[480px] flex-col rounded-lg border border-border bg-bg text-fg shadow-dialog outline-none';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

type ContentProps<T> = T & {
  /** Opened or closed from the keyboard: appear and leave without animation. */
  instant?: boolean;
};

export function DialogContent({
  className,
  instant,
  ...props
}: ContentProps<ComponentProps<typeof DialogPrimitive.Content>>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-instant={instant || undefined} className={scrimClass} />
      <DialogPrimitive.Content data-instant={instant || undefined} className={cn(contentClass, className)} {...props} />
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn('text-title-sm text-fg', className)} {...props} />;
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn('text-body text-fg-secondary', className)} {...props} />;
}

export const AlertDialog = AlertPrimitive.Root;
export const AlertDialogTrigger = AlertPrimitive.Trigger;
export const AlertDialogAction = AlertPrimitive.Action;
export const AlertDialogCancel = AlertPrimitive.Cancel;

export function AlertDialogContent({
  className,
  instant,
  ...props
}: ContentProps<ComponentProps<typeof AlertPrimitive.Content>>) {
  return (
    <AlertPrimitive.Portal>
      <AlertPrimitive.Overlay data-instant={instant || undefined} className={scrimClass} />
      <AlertPrimitive.Content
        data-instant={instant || undefined}
        className={cn(contentClass, 'max-w-[420px] p-6', className)}
        {...props}
      />
    </AlertPrimitive.Portal>
  );
}

export function AlertDialogTitle({ className, ...props }: ComponentProps<typeof AlertPrimitive.Title>) {
  return <AlertPrimitive.Title className={cn('text-title-sm text-fg [overflow-wrap:anywhere]', className)} {...props} />;
}

export function AlertDialogDescription({ className, ...props }: ComponentProps<typeof AlertPrimitive.Description>) {
  return <AlertPrimitive.Description className={cn('mt-2 text-body text-fg-secondary', className)} {...props} />;
}
