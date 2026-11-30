import { Keyboard, ListChecks } from 'lucide-react';
import { useId } from 'react';
import { Button, Kbd } from '@dashagent/ui';
import { openShortcuts } from '@/components/shortcuts-dialog';
import { shortcutKey } from '@/components/sidebar';
import { openAppPage } from '@/lib/navigate';

/** Settings → Help: the Welcome page (its checklist and the app's words) and the keyboard shortcuts, always reachable here. */
export function HelpSection() {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-help`}>
      <h2 id={`${id}-help`} className="text-title-sm text-fg">
        Help
      </h2>
      <p className="mt-0.5 text-body text-fg-secondary">What Dashagent does, and the keys it answers to.</p>

      <div className="mt-5 flex items-start justify-between gap-6 border-t border-border pt-4">
        <div className="min-w-0">
          <p className="text-body font-medium text-fg">Getting started</p>
          <p id={`${id}-welcome`} className="mt-0.5 text-caption text-fg-secondary">
            The steps to a first run, what’s done, and the words the app uses.
          </p>
        </div>
        <Button className="shrink-0" aria-describedby={`${id}-welcome`} onClick={() => openAppPage('welcome')}>
          <ListChecks strokeWidth={1.75} aria-hidden />
          Show the welcome
        </Button>
      </div>

      <div className="mt-4 flex items-start justify-between gap-6 border-t border-border pt-4">
        <div className="min-w-0">
          <p className="text-body font-medium text-fg">Keyboard shortcuts</p>
          <p id={`${id}-keys`} className="mt-0.5 text-caption text-fg-secondary">
            Every shortcut, by where it works. Press <Kbd>?</Kbd> or <Kbd>{shortcutKey}/</Kbd> anywhere.
          </p>
        </div>
        <Button className="shrink-0" aria-describedby={`${id}-keys`} onClick={(event) => openShortcuts(event.detail === 0)}>
          <Keyboard strokeWidth={1.75} aria-hidden />
          Show shortcuts
        </Button>
      </div>
    </section>
  );
}
