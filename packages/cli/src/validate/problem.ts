import type { Check, Problem } from '../problems';

/** A finding, with the column only when it's known. */
export function problem(
  severity: Problem['severity'],
  check: Check,
  file: string,
  line: number | null,
  message: string,
  fix: string,
  column: number | null = null,
): Problem {
  return { severity, check, file, line, column, message, fix };
}

/** Where `REFERENCE.md` is for an agent: `dashagent docs reference`. */
export const SEE_REFERENCE = '"dashagent docs reference" describes every key.';
export const SEE_AUTHORING = '"dashagent docs authoring" lists the SDK and the kit.';
