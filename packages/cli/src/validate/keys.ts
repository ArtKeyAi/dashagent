import { hostMatches } from '@dashagent/dashboard/check';
import type { Manifest } from '@dashagent/suite';
import type { Problem } from '../problems';
import { problem } from './problem';

/**
 * The dashboard's key headers, read from its source with a light pattern (best effort, so warnings): every key named in
 * a `keyHeaders` list is declared and not reserved, and every literal `https://host` in the same `netFetch` call is
 * under `domains:`, since the app sends key headers only there.
 */

const KEY_HEADERS = /\bkeyHeaders\b/g;
const KEY_NAME = /\bkey\s*:\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g;
const URL_LITERAL = /['"`](https?:\/\/[^'"`\s/$?#]+)/g;
/** How far back a `netFetch(` call may start before its `keyHeaders`, and how far its options run after. */
const CALL_BEFORE = 800;
const CALL_AFTER = 400;

export function keyHeaderProblems(files: Array<{ path: string; text: string }>, manifest: Manifest): Problem[] {
  const declared = new Set(Object.keys(manifest.keys ?? {}));
  const domains = (manifest.domains ?? []).map((domain) => (typeof domain === 'string' ? domain : domain.host));
  const reserved = new Map<string, string>();
  for (const [name, action] of Object.entries(manifest.actions ?? {})) for (const key of action.keys ?? []) reserved.set(key, `the action ${name}`);
  for (const [name, agent] of Object.entries(manifest.agents ?? {})) for (const key of agent.keys ?? []) reserved.set(key, `the subagent ${name}`);

  const problems: Problem[] = [];
  for (const { path, text } of files) {
    for (const match of text.matchAll(KEY_HEADERS)) {
      const at = match.index;
      const line = text.slice(0, at).split('\n').length;
      const list = text.slice(at, closing(text, at));
      for (const [, key] of list.matchAll(KEY_NAME)) {
        if (!declared.has(key!)) {
          problems.push(
            problem('warning', 'safety', path, line, `The dashboard sends the key ${key} in keyHeaders, but suite.yaml doesn't declare it, so the call is refused.`, `Declare ${key} under keys: in suite.yaml, or fix the name.`),
          );
        } else if (reserved.has(key!)) {
          problems.push(
            problem(
              'warning',
              'safety',
              path,
              line,
              `The key ${key} is reserved for ${reserved.get(key!)}, so the app never sends it from the dashboard.`,
              `Run the request in that action instead, or declare a separate key for the dashboard.`,
            ),
          );
        }
      }
      const start = text.lastIndexOf('netFetch(', at);
      if (start === -1 || at - start > CALL_BEFORE) continue;
      for (const [, url] of text.slice(start, at + CALL_AFTER).matchAll(URL_LITERAL)) {
        let parsed: URL;
        try {
          parsed = new URL(url!);
        } catch {
          continue;
        }
        if (domains.some((domain) => hostMatches(domain, parsed))) continue;
        problems.push(
          problem(
            'warning',
            'safety',
            path,
            line,
            `The dashboard sends key headers to ${parsed.host}, which isn't under domains: in suite.yaml, so the app refuses to send the key.`,
            `Add ${parsed.host} under domains: in suite.yaml.`,
          ),
        );
      }
    }
  }
  return problems;
}

/** The end of the `keyHeaders` list: its closing `]`, or a short window when it isn't a literal list. */
function closing(text: string, from: number): number {
  const open = text.indexOf('[', from);
  if (open === -1 || open - from > 40) return Math.min(text.length, from + 200);
  const end = text.indexOf(']', open);
  return end === -1 ? text.length : end;
}
