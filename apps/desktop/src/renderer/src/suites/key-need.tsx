import type { KeyInfo, KeyNeed, RunInfo } from '@halfdesk/types';
import { Check, ExternalLink } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { LoadingButton, Notice } from '@halfdesk/ui';
import { call, errorMessage } from '@/lib/data';
import { KeyLink } from './setup-keys';

/** The action a run that failed for a key belongs to, by its title: the run's action, else the first that needs it. */
export const needingAction = (run: Pick<RunInfo, 'action'>, need: KeyNeed): string =>
  run.action?.title ?? run.action?.name ?? need.actions[0]?.title ?? 'This run';

/** "Check DR needs your Ahrefs API key", or once it's set up, "Your Ahrefs API key is set up": the heading wherever it shows. */
export const keyNeedTitle = (run: Pick<RunInfo, 'action'>, need: KeyNeed): string =>
  need.state === 'ready' ? `Your ${need.title} is set up` : `${needingAction(run, need)} needs your ${need.title}`;

/**
 * A run that failed for a key, fixed where it failed (the dashboard's notice, the run card): what the key is for and
 * where to get it, in the suite's own words, then the keychain field (a saved key with the same name is offered
 * first). Saving links it to the suite, and "Run <action> again" goes on from there. The value goes straight to the
 * keychain, as everywhere else; only its name is linked. `extra` sits beside the run button (the notice's Open
 * Connect).
 */
export function KeyNeedFix({ run, need, suiteName: given, extra }: { run: RunInfo; need: KeyNeed; suiteName?: string; extra?: ReactNode }) {
  const [stored, setStored] = useState<KeyInfo[] | null>(null);
  // The run card doesn't hold its suite: its name labels the key in the keychain.
  const [fetched, setFetched] = useState<string | null>(null);
  const suiteName = given ?? fetched ?? 'this suite';
  useEffect(() => {
    if (given === undefined) call('suites.get', { suiteId: run.suiteId }).then((suite) => setFetched(suite.name), () => {});
  }, [given, run.suiteId]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    call('keys.list', {}).then(setStored, () => setStored([]));
  }, []);

  const ready = saved || need.state === 'ready';
  const action = needingAction(run, need);
  const entry = { name: need.name, title: need.title, description: need.description, required: false, boundTo: need.boundTo, stored: need.state === 'ready' };

  const again = async () => {
    setBusy(true);
    setError(null);
    try {
      await call('runs.resume', { runId: run.id });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col">
      {!ready && need.description && (
        <p dir="auto" className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">
          {need.description}
        </p>
      )}
      {!ready && need.link && (
        <a
          href={need.link}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-1 inline-flex max-w-full items-center gap-1 self-start text-caption text-fg underline underline-offset-2"
          title={need.link}
        >
          <span className="min-w-0 truncate">Get one from {hostOf(need.link)}</span>
          <ExternalLink className="size-3 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        </a>
      )}
      {ready ? (
        <p role="status" className="appear mt-2.5 flex min-w-0 items-start gap-1.5 text-caption text-fg-secondary">
          <Check className="mt-px size-3.5 shrink-0 text-status-running" strokeWidth={1.75} aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {saved ? `Saved to your keychain and linked to ${suiteName}.` : `Your ${need.title} is set up now.`}
          </span>
        </p>
      ) : (
        <KeyLink entry={entry} stored={stored} suiteId={run.suiteId} suiteName={suiteName} onBind={async (name, keyName) => {
          await call('suites.setSetup', { suiteId: run.suiteId, keys: { [name]: keyName } });
          setSaved(true);
        }} />
      )}
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
      {((ready && run.canResume) || extra) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {ready && run.canResume && (
            <LoadingButton size="sm" variant="primary" loading={busy} onClick={() => void again()}>
              Run {action} again
            </LoadingButton>
          )}
          {extra}
        </div>
      )}
    </div>
  );
}

function hostOf(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return 'its site';
  }
}
