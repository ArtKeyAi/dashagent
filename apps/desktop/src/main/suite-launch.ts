import { SuiteId } from '@dashagent/types';

/** M6e: a suite's shortcut starts Dashagent with `--suite=<id>`, which opens that suite in its own window. */
export const SUITE_ARG = '--suite';

export function suiteArg(suiteId: SuiteId): string {
  return `${SUITE_ARG}=${suiteId}`;
}

/**
 * The suite a launch asks for, or null. Chromium reorders a second launch's arguments and appends its own switches
 * (`second-instance`), so the whole argv is searched. An id that isn't one is ignored.
 */
export function suiteFromArgv(argv: readonly string[]): SuiteId | null {
  const prefix = `${SUITE_ARG}=`;
  const arg = argv.find((item) => item.startsWith(prefix));
  if (arg === undefined) return null;
  const parsed = SuiteId.safeParse(arg.slice(prefix.length));
  return parsed.success ? parsed.data : null;
}
