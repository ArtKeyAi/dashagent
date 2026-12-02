import type { PendingReview } from '@halfdesk/types';
import { useEffect, useState } from 'react';
import { Button, LoadingButton, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@halfdesk/ui';
import { FloatingBar } from './floating-bar';
import type { ReviewPreview } from './review-preview';
import { FoldedText } from './suggestion-bar';

/**
 * A waiting chat change shown in the frame before it's kept: the waiting dot, "Previewing a change: summary", what
 * that means on one line, and Back to current, Discard and Keep. It floats like the suggestion bar and takes its place
 * while it shows. If the proposed version didn't build, the bar says so (the frame still shows the current one), and
 * an error the preview hit replaces the line; Keep and Discard stay either way.
 */
export function PreviewBar({
  preview,
  panelOpen,
  panelInstant,
  onHeight,
}: {
  preview: ReviewPreview;
  panelOpen: boolean;
  panelInstant: boolean;
  onHeight: (height: number) => void;
}) {
  const { previewed, problem, busy } = preview;
  const open = previewed !== null;
  // The bar keeps what it showed while it leaves.
  const [shown, setShown] = useState<PendingReview | null>(previewed);
  useEffect(() => {
    if (previewed) setShown(previewed);
  }, [previewed]);
  const unloaded = problem !== null && !problem.loaded;

  return (
    <FloatingBar open={open} empty={!shown} label="Previewing a change" panelOpen={panelOpen} panelInstant={panelInstant} onHeight={onHeight}>
      {shown && (
        <>
          <div className="flex min-w-0 items-center gap-3 pt-3 pr-3 pl-4">
            <StatusDot tone={unloaded ? 'failed' : 'waiting'} />
            <FoldedText className="min-w-0 flex-1 text-body" full={`${unloaded ? 'Couldn’t preview' : 'Previewing a change'}: ${shown.summary}`}>
              <span className="text-fg-secondary">{unloaded ? 'Couldn’t preview:' : 'Previewing a change:'}</span> <span className="font-medium text-fg">{shown.summary}</span>
            </FoldedText>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 pt-1 pr-3 pb-3 pl-9">
            {problem ? (
              <FoldedText className="min-w-[180px] flex-1 basis-[180px] text-caption text-fg-secondary" role="alert" full={problem.message}>
                {problem.loaded && 'It hit an error: '}
                {problem.message}
              </FoldedText>
            ) : (
              <p className="min-w-[180px] flex-1 basis-[180px] text-caption text-fg-secondary">This is the proposed version. Nothing is kept until you click Keep.</p>
            )}
            <div className="flex shrink-0 items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" disabled={busy !== null} onClick={preview.back}>
                    Back to current
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-64">
                  Shows your dashboard as it is. The change keeps waiting for you.
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <LoadingButton loading={busy === 'discard'} disabled={busy === 'keep'} onClick={() => void preview.discard()}>
                    Discard
                  </LoadingButton>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-64">
                  Drops the change. Your dashboard stays as it is.
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <LoadingButton variant="primary" loading={busy === 'keep'} disabled={busy === 'discard'} onClick={() => void preview.keep()}>
                    Keep
                  </LoadingButton>
                </TooltipTrigger>
                <TooltipContent side="top" align="end" className="max-w-64">
                  Keeps it as one change. Undo is in History.
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </>
      )}
    </FloatingBar>
  );
}
