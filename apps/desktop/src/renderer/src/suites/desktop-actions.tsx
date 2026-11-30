import type { SuiteId, SuiteShortcuts } from '@dashagent/types';
import { Check, X } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, cn, StatusDot } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { windowSuite } from '@/lib/suite-window';

/** Where the shortcuts went, in the system's words. */
function placesText(result: SuiteShortcuts): string {
  const menu = platform === 'win32' ? 'the Start menu' : platform === 'darwin' ? 'your Applications folder' : 'the app menu';
  if (result.desktop && result.menu) return `on your Desktop and in ${menu}`;
  if (result.desktop) return 'on your Desktop';
  return `in ${menu}`;
}

type Notice = { kind: 'done'; name: string; result: SuiteShortcuts } | { kind: 'failed'; text: string };

/**
 * M6e: a suite as its own app. "Create desktop shortcut" puts it on the Desktop and in the Start menu; "Open in its own
 * window" opens it apart from Dashagent (in that window, "Open in Dashagent" goes back to the main one). The result is
 * a notice the caller places: under the buttons in Settings, or `floating` in a dashboard's notice stack.
 */
export function useDesktopActions(suite: { id: SuiteId; name: string }, { floating = false }: { floating?: boolean } = {}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const inOwnWindow = windowSuite === suite.id;
  const close = useCallback(() => setNotice(null), []);

  const createShortcut = async () => {
    setNotice(null);
    try {
      const result = await call('app.createShortcut', { suiteId: suite.id });
      setNotice({ kind: 'done', name: suite.name, result });
    } catch (cause) {
      setNotice({ kind: 'failed', text: `Couldn’t create the shortcut: ${errorMessage(cause)}` });
    }
  };

  const openWindow = () => {
    const opening = inOwnWindow ? call('app.openMainWindow', { suiteId: suite.id }) : call('app.openSuiteWindow', { suiteId: suite.id });
    opening.catch((cause: unknown) => setNotice({ kind: 'failed', text: `Couldn’t open the window: ${errorMessage(cause)}` }));
  };

  return {
    createShortcut: () => void createShortcut(),
    openWindow,
    /** The menu label for `openWindow`. */
    openWindowLabel: inOwnWindow ? 'Open in Dashagent' : 'Open in its own window',
    notice: notice && <DesktopNotice notice={notice} floating={floating} onClose={close} />,
  };
}

/**
 * Floating, it's a card in the dashboard's notice stack (bottom left of the dashboard, DESIGN.md "Notices"), so it covers
 * neither the app's sidebar nor its bars, and it leaves after 8 s, never while hovered. Inline, under the buttons that
 * made it, it's flat and stays until dismissed, so nothing below it moves on its own.
 */
function DesktopNotice({ notice, floating, onClose }: { notice: Notice; floating: boolean; onClose: () => void }) {
  const [hovered, setHovered] = useState(false);
  useEffect(() => {
    if (!floating || hovered) return;
    const timer = setTimeout(onClose, 8_000);
    return () => clearTimeout(timer);
  }, [floating, hovered, onClose]);

  let body: ReactNode;
  if (notice.kind === 'done') {
    body = (
      <>
        <Check className="mt-0.5 size-4 shrink-0 text-fg-secondary" strokeWidth={1.75} aria-hidden />
        <p className="min-w-0 flex-1 text-body text-fg [overflow-wrap:anywhere]">
          {notice.name} is {notice.result.already ? 'already ' : ''}
          {placesText(notice.result)}.
          <span className="block text-caption text-fg-tertiary">It opens in its own window.</span>
        </p>
      </>
    );
  } else {
    body = (
      <p className="min-w-0 flex-1 text-body text-fg-secondary [overflow-wrap:anywhere]">
        <StatusDot tone="failed" className="mr-2 inline-block align-middle" />
        {notice.text}
      </p>
    );
  }
  return (
    <div
      role={notice.kind === 'failed' ? 'alert' : 'status'}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className={cn(
        'flex min-w-0 items-start gap-2 rounded-md border border-border bg-bg p-3',
        floating
          ? 'shadow-layer transition-[opacity,translate] duration-200 ease-out starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0'
          : 'appear mt-2',
      )}
    >
      {body}
      <Button variant="ghost" size="sm" aria-label="Dismiss" className="-my-1 w-7 shrink-0 px-0" onClick={onClose}>
        <X strokeWidth={1.75} aria-hidden />
      </Button>
    </div>
  );
}
