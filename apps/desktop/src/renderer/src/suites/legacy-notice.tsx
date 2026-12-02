import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@halfdesk/ui';
import type { OrchestratorStatus } from '@halfdesk/types';
import { call, listen } from '@/lib/data';

const DISMISSED = 'halfdesk.legacyNotice.dismissed';

/** A dismissal from before the rename to Halfdesk counts too, with the notice's text renamed. */
function dismissedText(): string | null {
  try {
    return localStorage.getItem(DISMISSED) ?? localStorage.getItem('dashagent.legacyNotice.dismissed')?.replaceAll('Dashagent', 'Halfdesk') ?? null;
  } catch {
    return null;
  }
}

/**
 * The old-suites notice (M6d): what the first start of this build removed, from the orchestrator's `system.info` (main
 * passes it on in its status). The orchestrator returns the same text on every start, so the dismissal is kept here,
 * by its text.
 */
function useLegacyNotice(): [string | null, () => void] {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const show = (status: OrchestratorStatus) => {
      const notice = status.info?.legacyNotice ?? null;
      if (live && notice && dismissedText() !== notice) setText(notice);
    };
    call('orchestrator.status', {}).then(show, () => {});
    const stop = listen((event) => {
      if (event.name === 'orchestrator.status') show(event.payload);
    });
    return () => {
      live = false;
      stop();
    };
  }, []);
  const dismiss = () => {
    try {
      if (text) localStorage.setItem(DISMISSED, text);
    } catch {
      // Not kept: it shows again next time.
    }
  };
  return [text, dismiss];
}

/**
 * One dismissible line at the top of the AI Suites page, above `children` (the list). No dot: nothing waits and
 * nothing broke. Its X fades it out in 150ms, then the list moves up into its place with a transform (200ms); under
 * reduced motion it only fades.
 */
export function LegacyNotice({ children }: { children: ReactNode }) {
  const [text, dismiss] = useLegacyNotice();
  const [phase, setPhase] = useState<'shown' | 'leaving' | 'gone'>('shown');
  const notice = useRef<HTMLDivElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const shift = useRef(0);

  const close = () => {
    dismiss();
    shift.current = notice.current?.offsetHeight ?? 0;
    setPhase('leaving');
    setTimeout(() => setPhase('gone'), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 120 : 150);
  };

  // The list starts where it was (under the notice) and moves up into place.
  useLayoutEffect(() => {
    const list = below.current;
    if (phase !== 'gone' || !list || shift.current === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    list.style.transition = 'none';
    list.style.transform = `translateY(${shift.current}px)`;
    void list.offsetHeight;
    list.style.transition = 'transform 200ms cubic-bezier(0.23, 1, 0.32, 1)';
    list.style.transform = '';
    shift.current = 0;
  }, [phase]);

  return (
    <>
      {text && phase !== 'gone' && (
        <div ref={notice} className="px-6 pt-5">
          <div
            role="status"
            className={`flex max-w-[760px] items-center gap-2 rounded-md border border-border bg-bg-subtle py-1 pr-1 pl-3 transition-opacity ease-out ${phase === 'leaving' ? 'opacity-0 duration-150' : 'opacity-100 duration-200 starting:opacity-0'}`}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <p tabIndex={0} className="min-w-0 flex-1 truncate text-body text-fg-secondary outline-none focus-visible:underline">
                  {text}
                </p>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="start" className="max-w-96 [overflow-wrap:anywhere]">
                {text} Their folders stay on disk.
              </TooltipContent>
            </Tooltip>
            <Button variant="ghost" size="sm" aria-label="Dismiss" className="w-7 shrink-0 px-0" disabled={phase === 'leaving'} onClick={close}>
              <X strokeWidth={1.75} aria-hidden />
            </Button>
          </div>
        </div>
      )}
      <div ref={below} className="min-h-0 flex-1">
        {children}
      </div>
    </>
  );
}
