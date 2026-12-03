import { isDeclined, type RunInfo } from '@halfdesk/types';
import { LoadingButton, Notice } from '@halfdesk/ui';
import { useState } from 'react';
import { resumeRun, showConnect } from '../../react/actions';
import { errorMessage } from './util';

/**
 * Words that say a tool, key or file the step needs isn't there (an MCP server, an API key, a helper script), so the
 * fix is in the suite's Connect (More → Connect in the app) rather than another try.
 */
const MISSING = /\b(mcp|mcp servers?|keys?|credentials?|unavailable|not (available|configured|connected|installed|set up)|missing|no access)\b/i;

/** True when a run's error reads like something it needs isn't set up. */
export const needsSetup = (error: string | null | undefined): boolean => !!error && MISSING.test(error);

/**
 * A run that didn't finish (M6b): which step failed and why, in its own words, and Try again while the run can go on
 * from that step. Renders nothing for a run that didn't fail. Put it where the run's work shows (a work sheet, a row's
 * details), so a failure reads as one in the field's own pages too.
 */
export function RunProblem({ run }: { run: RunInfo }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (run.status !== 'failed' || isDeclined(run)) return null;
  const step = run.steps.find((item) => item.status === 'failed') ?? null;
  const why = step?.error ?? run.error ?? 'It ended without saying why.';
  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      await resumeRun({ runId: run.id });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  if (run.needsKey) return <KeyNeeded run={run} />;
  // The button sits under the words, not beside them: a long step title and its error need the full width.
  return (
    <Notice tone="failed">
      <p className="text-body text-fg wrap-anywhere">{step ? `${step.title} didn’t finish` : 'This run didn’t finish'}</p>
      <p className="mt-0.5 text-caption text-fg-secondary wrap-anywhere">{why}</p>
      {needsSetup(why) && (
        <p className="mt-1 text-caption text-fg-tertiary">
          Something it needs isn’t set up. Add it in Connect (the suite’s More menu, at the top), then try again.
        </p>
      )}
      {error && <p className="mt-1 text-caption text-fg-secondary wrap-anywhere">{error}</p>}
      {run.canResume && (
        <LoadingButton size="sm" className="mt-2.5" loading={busy} onClick={() => void retry()}>
          Try again
        </LoadingButton>
      )}
    </Notice>
  );
}

/**
 * A run that failed for a key (`run.needsKey`): which key, what it's for, and a button that opens the app's own field
 * for it (`showConnect`), since a dashboard never holds a key. Once the key is set up, Run again goes on from there.
 * Renders nothing for a run that didn't fail for a key. `RunProblem` and `ActionButton` show it themselves.
 */
export function KeyNeeded({ run }: { run: RunInfo }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const need = run.status === 'failed' ? run.needsKey : null;
  if (!need) return null;
  const action = run.action?.title ?? need.actions[0]?.title ?? 'This run';
  const ready = need.state === 'ready';
  const act = async () => {
    setBusy(true);
    setError(null);
    try {
      if (ready) await resumeRun({ runId: run.id });
      else await showConnect({ key: need.name });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Notice tone="failed">
      <p className="text-body text-fg wrap-anywhere">
        {ready ? `Your ${need.title} is set up` : `${action} needs your ${need.title}`}
      </p>
      {!ready && need.description && <p className="mt-0.5 text-caption text-fg-secondary wrap-anywhere">{need.description}</p>}
      {error && <p className="mt-1 text-caption text-fg-secondary wrap-anywhere">{error}</p>}
      {(!ready || run.canResume) && (
        <LoadingButton size="sm" className="mt-2.5" loading={busy} onClick={() => void act()}>
          {ready ? `Run ${action} again` : `Add your ${need.title}`}
        </LoadingButton>
      )}
    </Notice>
  );
}
