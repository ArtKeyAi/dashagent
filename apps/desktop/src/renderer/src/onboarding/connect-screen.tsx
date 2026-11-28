import type { PipelineDetail } from '@dashagent/types';
import { useState, type MutableRefObject } from 'react';
import { Play } from 'lucide-react';
import { Button, cn, Kbd, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { Connect } from './connect';
import { requestConnect, requestRun } from './requests';
import { useRequirements } from './use-requirements';

const RUN_KEY = platform === 'darwin' ? '⌘ Enter' : 'Ctrl Enter';

/**
 * Connect as its own screen, right after an import is accepted with something missing. The pipeline is already
 * added: Later opens it (its Setup tab holds the same checklist), and Run opens it with a run starting through the Run
 * form, so the workflow's inputs are asked for as usual. Run is the footer's primary once nothing required is missing.
 */
export function ConnectScreen({
  pipeline,
  instant,
  update = false,
  leaveRef,
  onOpen,
}: {
  pipeline: PipelineDetail;
  instant: boolean;
  /** An applied update rather than a new pipeline. */
  update?: boolean;
  /** Set to this screen's way out (Later), for the top bar's back button and Escape. */
  leaveRef: MutableRefObject<() => void>;
  /** Opens the pipeline's own page, with its detail as it is now (what was fixed here changes `needsSetup`). */
  onOpen: (detail: PipelineDetail) => void;
}) {
  const data = useRequirements(pipeline.id);
  const { ready } = data;
  const [leaving, setLeaving] = useState(false);

  const open = async () => {
    if (leaving) return;
    setLeaving(true);
    onOpen(await call('pipelines.get', { pipelineId: pipeline.id }).catch(() => pipeline));
  };
  const later = () => {
    if (!ready) requestConnect({ pipelineId: pipeline.id, focus: null, reason: null });
    void open();
  };
  const run = () => {
    if (!ready) return;
    requestRun(pipeline.id);
    void open();
  };
  leaveRef.current = later;
  useHotkey(
    'enter',
    () => {
      // Connect everything's confirm takes Ctrl+Enter for its Start while it's open.
      if (!document.querySelector('[role="dialog"],[role="alertdialog"],[aria-labelledby="connect-all-title"]')) run();
    },
    { mod: true, enabled: ready },
  );

  return (
    <div
      className={cn(
        'flex h-full min-h-0 flex-col',
        !instant && 'transition-[opacity,transform] duration-240 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-opacity motion-reduce:duration-120 motion-reduce:starting:translate-y-0',
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <article aria-labelledby="connect-title" className="px-6 pt-5 pb-16">
          <div className="max-w-[680px]">
            <h2 id="connect-title" dir="auto" className="line-clamp-2 text-title text-balance text-fg [overflow-wrap:anywhere]" title={pipeline.name}>
              Connect what {pipeline.name} needs
            </h2>
            <p className="mt-1 max-w-[600px] text-body text-fg-secondary">
              {update ? 'The update is applied.' : 'It’s added to your pipelines.'} A run starts only once everything it needs is here, so nothing is
              spent on a run that can’t finish.
            </p>
            <div className="mt-8">
              <Connect pipelineId={pipeline.id} pipelineName={pipeline.name} data={data} instant={instant} />
            </div>
          </div>
        </article>
      </div>
      <footer aria-label="Connect" className="flex shrink-0 items-center justify-between gap-6 border-t border-border bg-bg px-6 py-3">
        <p className="min-w-0 text-caption text-fg-secondary">
          {ready ? 'Ready to run.' : 'You can finish this later from the pipeline’s Setup tab.'}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <Button onClick={later}>{ready ? 'Open pipeline' : 'Later'}</Button>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* A disabled button gets no pointer events, so the wrapper carries the tooltip that says why. */}
              <span className="inline-flex" tabIndex={ready ? -1 : 0}>
                <Button variant="primary" disabled={!ready} aria-busy={leaving || undefined} onClick={run}>
                  <Play strokeWidth={1.75} aria-hidden />
                  Run
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" align="end" className="flex max-w-64 items-center gap-2">
              {ready ? (
                <>
                  Open it and start a run <Kbd variant="inverse">{RUN_KEY}</Kbd>
                </>
              ) : (
                'Runs can start once everything required is connected, or set to Run without it.'
              )}
            </TooltipContent>
          </Tooltip>
        </div>
      </footer>
    </div>
  );
}
