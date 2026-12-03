import { cn, Spinner } from '@halfdesk/ui';
import { useEffect, useRef, useState } from 'react';
import { importDropped } from '../react/actions';
import { UploadIcon } from './icons';
import { StatusMark } from './status-mark';

/** Without a `dragover` this long, the drag left or ended (Escape doesn't always say so). */
const OVER_MS = 400;
const SHOWN_MS = { done: 4000, failed: 8000 } as const;

type Said = { tone: 'busy' | 'done' | 'failed'; text: string };

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

/**
 * The dashboard-wide drop, which the runtime renders beside every dashboard (2026-12-03): files dragged from the
 * desktop and dropped anywhere land in the suite's `inbox/`, through the same path as an import. A drop zone of the
 * dashboard's own (one that calls `preventDefault`, like `ImportButton`) takes its drops instead, and this stays out
 * of its way. A line at the top says what was added, or why not (the bottom is the RunPanel's).
 */
export function FileDrop() {
  const [over, setOver] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const overTimer = useRef(0);

  useEffect(() => {
    const leave = () => {
      window.clearTimeout(overTimer.current);
      setOver(false);
    };
    const onEnter = (event: DragEvent) => {
      if (hasFiles(event) && !event.defaultPrevented) event.preventDefault();
    };
    // Shown on `dragover` only: a drop zone of the dashboard may take `dragover` alone, and entering it straight from
    // outside the frame mustn't flash the overlay.
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // A drop zone of the dashboard took it (its handler ran first, on the way up).
      if (event.defaultPrevented) return leave();
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setOver(true);
      window.clearTimeout(overTimer.current);
      overTimer.current = window.setTimeout(leave, OVER_MS);
    };
    const onLeave = (event: DragEvent) => {
      if (!event.relatedTarget) leave();
    };
    const onDrop = (event: DragEvent) => {
      leave();
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      setSaid({ tone: 'busy', text: files.length === 1 ? `Adding ${files[0]!.name}…` : `Adding ${files.length} files…` });
      importDropped(files).then(
        (added) => setSaid({ tone: 'done', text: added.length === 1 ? `Added ${added[0]!.path}` : `Added ${added.length} files to inbox/` }),
        (error: unknown) => setSaid({ tone: 'failed', text: error instanceof Error ? error.message : String(error) }),
      );
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      leave();
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  useEffect(() => {
    if (!said || said.tone === 'busy') return;
    const timer = window.setTimeout(() => setSaid(null), SHOWN_MS[said.tone]);
    return () => window.clearTimeout(timer);
  }, [said]);

  return (
    <>
      <div
        aria-hidden
        className={cn(
          'pointer-events-none fixed inset-2 z-50 flex items-center justify-center rounded-md border border-dashed border-border-strong bg-bg/80 transition-opacity duration-150 ease-out motion-reduce:duration-100',
          over ? 'opacity-100' : 'opacity-0',
        )}
      >
        <span className="flex items-center gap-2 rounded-md border border-border bg-bg px-3 py-2 text-body text-fg shadow-layer">
          <UploadIcon className="size-4 text-fg-secondary" />
          Drop to add to the inbox
        </span>
      </div>
      {said && (
        <div
          role="status"
          className="appear fixed top-4 left-1/2 z-50 flex max-w-[min(480px,calc(100vw-32px))] -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-bg px-3 py-2 text-body text-fg shadow-layer"
        >
          {said.tone === 'busy' ? <Spinner className="size-3.5" /> : <StatusMark mark={{ tone: said.tone === 'done' ? 'running' : 'failed', label: said.tone, done: said.tone === 'done' }} />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{said.text}</span>
        </div>
      )}
    </>
  );
}
