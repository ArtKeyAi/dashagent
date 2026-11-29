import { posix } from 'node:path';
import { ActionName, BundleName, type Manifest } from '@dashagent/suite';
import { titleOf } from '../names';
import type { KeptPath } from '../summary';
import { keptTarget } from './keep';
import { CODE_EXT } from './scan';

/**
 * M6d: what code proposes from the source's instructions, for a v2 `suite.yaml` (the import agent may refine it):
 * - **bundles** from the item folders the texts name (`posts/<slug>/post.md`), with `primary`, `meta` and the parts in
 *   the order the texts first name them; `<post>/x` reads as the `posts` bundle's part;
 * - **outputs** from files written outside a bundle with a placeholder in their name (`reports/<date>-<account>.md`);
 * - **actions** from the helper scripts the texts run (`node helpers/check.mjs <slug>`): quick when they only read and
 *   check, tracked with a gate when they publish, send, delete or pay, tracked otherwise.
 */

export interface ProposalText {
  text: string;
  /** The source file the text is from. */
  foundIn: string;
  /** The subagent whose instructions it is, for a part's `by`. */
  agent: string | null;
}

export interface Proposals {
  bundles: NonNullable<Manifest['bundles']>;
  outputs: string[];
  actions: NonNullable<Manifest['actions']>;
}

type Bundle = NonNullable<Manifest['bundles']>[string];
type Action = NonNullable<Manifest['actions']>[string];
type Part = Exclude<NonNullable<Bundle['parts']>[number], string>;

const PLACEHOLDER = String.raw`(?:<[A-Za-z][\w-]*>|\{[A-Za-z][\w-]*\})`;
/** `folder/<key>/rest` (or `<alias>/rest`): an item folder and a path inside it. */
const ITEM_PATH = new RegExp(String.raw`(?<![\w./<>{}-])((?:[A-Za-z0-9_.-]+/)*)(${PLACEHOLDER})/((?:[\w.*<>{}-]+/)*[\w.*<>{}-]*)`, 'g');
/** `folder/name-with-<placeholder>.ext`: one file per run, outside any item folder. */
const OUTPUT_PATH = new RegExp(String.raw`(?<![\w./<>{}-])((?:[A-Za-z0-9_.-]+/)+)([\w.-]*${PLACEHOLDER}[\w.<>{}-]*)(?![\w/<>{}-])`, 'g');
/** Top folders that hold the suite's own definition, never its output. */
const NOT_OUTPUT = new Set(['agents', 'skills', 'commands', 'hooks', 'dashboard', 'scripts', 'bin', 'helpers', 'prompts', 'templates', 'data', 'node_modules', 'src', 'lib', 'docs']);
const WRITES = /\b(?:write|writes|wrote|save|saves|create|creates|produce|produces|output|outputs|render|renders)\b/i;

const keyOf = (placeholder: string) => placeholder.slice(1, -1).replaceAll('-', '_');
const singular = (word: string) => word.replace(/(?<=[a-z])s$/, '');

/** Proposes bundles, outputs and actions. `files` are the source's files, `keep` where they land in the suite. */
export function propose(texts: ProposalText[], files: ReadonlySet<string>, keep: readonly KeptPath[]): Proposals {
  const codeFolders = new Set([...files].filter((path) => CODE_EXT.test(path) && path.includes('/')).map((path) => path.split('/')[0]!.toLowerCase()));
  const outputFolder = (folder: string) => {
    const top = folder.split('/')[0]!.toLowerCase();
    return !top.startsWith('.') && !NOT_OUTPUT.has(top) && !codeFolders.has(top);
  };
  const bundles = findBundles(texts, outputFolder);
  // A folder inside a bundle's items (`images/<name>.webp` next to `<post>/images/cover.jpg`) is no output of its own.
  const itemFolders = new Set(bundles.flatMap((bundle) => (bundle.spec.parts ?? []).map((part) => (typeof part === 'string' ? part : part.file)).filter((file) => file.includes('/')).map((file) => file.split('/')[0]!.toLowerCase())));
  const outputs = findOutputs(texts, (folder) => outputFolder(folder) && !itemFolders.has(folder.split('/')[0]!.toLowerCase()));
  const actions = findActions(texts, files, keep, bundles);
  return { bundles: Object.fromEntries(bundles.map((bundle) => [bundle.name, bundle.spec])), outputs, actions };
}

// ---- bundles ----------------------------------------------------------------------------------------

interface FoundBundle {
  name: string;
  folder: string;
  key: string;
  spec: Bundle;
}

function findBundles(texts: ProposalText[], outputFolder: (folder: string) => boolean): FoundBundle[] {
  const found = new Map<string, { folder: string; key: string; parts: Map<string, { order: number; by: string | null; glob: boolean }> }>();
  const aliased: Array<{ alias: string; rest: string; order: number; by: string | null }> = [];
  let order = 0;
  const addPart = (bundle: { parts: Map<string, { order: number; by: string | null; glob: boolean }> }, rest: string, at: number, by: string | null) => {
    const clean = rest.replace(/\.+$/, '');
    if (!clean || clean.endsWith('/')) return;
    const glob = new RegExp(PLACEHOLDER).test(clean);
    const file = glob ? clean.replace(new RegExp(PLACEHOLDER, 'g'), '*') : clean;
    const known = bundle.parts.get(file);
    if (!known) bundle.parts.set(file, { order: at, by, glob });
    else if (!known.by && by) known.by = by;
  };

  for (const { text, agent } of texts) {
    for (const line of text.split('\n')) {
      const by = agent && WRITES.test(line) ? agent : null;
      for (const match of line.matchAll(ITEM_PATH)) {
        const [, prefix = '', placeholder = '', rest = ''] = match;
        const at = order++;
        if (prefix === '') {
          aliased.push({ alias: keyOf(placeholder), rest, order: at, by });
          continue;
        }
        const folder = prefix.slice(0, -1);
        if (!outputFolder(folder) || new RegExp(PLACEHOLDER).test(folder)) continue;
        const name = posix.basename(folder).toLowerCase();
        if (!BundleName.safeParse(name).success) continue;
        const bundle = found.get(name) ?? { folder, key: keyOf(placeholder), parts: new Map() };
        found.set(name, bundle);
        addPart(bundle, rest, at, by);
      }
      // `posts/<slug>` with no slash after it names the folder too.
      for (const match of line.matchAll(OUTPUT_PATH)) {
        const [, prefix = '', segment = ''] = match;
        const folder = prefix.slice(0, -1);
        const name = posix.basename(folder).toLowerCase();
        if (new RegExp(`^${PLACEHOLDER}$`).test(segment) && outputFolder(folder) && BundleName.safeParse(name).success && !found.has(name)) {
          found.set(name, { folder, key: keyOf(segment), parts: new Map() });
        }
      }
    }
  }
  for (const item of aliased) {
    const bundle = [...found.entries()].find(([name]) => name === item.alias || singular(name) === item.alias)?.[1];
    if (bundle) addPart(bundle, item.rest, item.order, item.by);
  }

  return [...found.entries()].map(([name, bundle]) => {
    const parts = [...bundle.parts.entries()].sort((a, b) => a[1].order - b[1].order);
    const plain = parts.filter(([, part]) => !part.glob).map(([file]) => file);
    const markdown = plain.filter((file) => /\.md$/i.test(file));
    const primary = [`${singular(name)}.md`, 'index.md', 'README.md'].find((file) => markdown.includes(file)) ?? markdown.at(-1);
    const meta = plain.includes('meta.json') ? 'meta.json' : undefined;
    const spec: Bundle = {
      title: titleOf(name),
      path: `${bundle.folder}/{${bundle.key}}`,
      ...(primary ? { primary } : {}),
      ...(meta ? { meta } : {}),
      parts: parts
        .filter(([file]) => file !== meta)
        .slice(0, 100)
        .map(([file, part]): string | Part => (part.glob || part.by ? { file, ...(part.glob ? { optional: true } : {}), ...(part.by ? { by: part.by } : {}) } : file)),
    };
    if (spec.parts?.length === 0) delete spec.parts;
    return { name, folder: bundle.folder, key: bundle.key, spec };
  });
}

function findOutputs(texts: ProposalText[], outputFolder: (folder: string) => boolean): string[] {
  const outputs: string[] = [];
  for (const { text } of texts) {
    for (const match of text.matchAll(OUTPUT_PATH)) {
      const [, prefix = '', segment = ''] = match;
      if (new RegExp(`^${PLACEHOLDER}$`).test(segment) || !outputFolder(prefix.slice(0, -1))) continue;
      const ext = /(\.[A-Za-z0-9]+)$/.exec(segment.replace(new RegExp(PLACEHOLDER, 'g'), ''))?.[1] ?? '';
      const glob = `${prefix}*${ext}`;
      if (!outputs.includes(glob)) outputs.push(glob);
    }
  }
  return outputs.slice(0, 100);
}

// ---- actions ----------------------------------------------------------------------------------------

const RUNNER = /^(?:\$\s+)?(?:node|nodejs|python3?|py|bash|sh|zsh|pwsh|powershell|bun|deno run|tsx|npx tsx|ruby)\s+(?:-\S+\s+)*(\S+)(.*)$/;
const DIRECT = /^(?:\$\s+)?(\.\/\S+)(.*)$/;
const SHELL_STOP = /^(?:\||\|\||&&|;|>>?|<|2>&1|2>|#)$/;
const GATES: Array<[RegExp, 'publish' | 'send' | 'delete' | 'money']> = [
  [/^(?:publish|push|deploy|upload|post|release)$/, 'publish'],
  [/^(?:send|email|mail|notify|message)$/, 'send'],
  [/^(?:delete|remove|purge|drop|rm|destroy|clean)$/, 'delete'],
  [/^(?:pay|charge|buy|purchase|order)$/, 'money'],
];
const CHECKS = /^(?:check|lockcheck|lint|verify|validate|test|count|list|lookup|status|stat|inspect|diff|show|get|read|search|find|preview)$/;
const CHANGES = /^(?:set|update|write|create|add|edit|move|rename|make|build|fix)$/;

interface Call {
  run: string;
  args: string[];
  line: string;
}

/** A code span in a line of instructions. */
export const CODE_SPAN = /`([^`\n]+)`/g;
/** A line that is a command by itself (in a code block), with no code span. */
export const isCommandLine = (line: string) => /^\s{0,3}(?:\$\s+)?(?:node|python3?|bash|sh|pwsh)\s/.test(line) && !line.includes('`');

/** The script a command runs (quotes off, as written) and what follows it; null when it runs none. */
export function commandScript(command: string): { script: string; rest: string } | null {
  const match = RUNNER.exec(command) ?? DIRECT.exec(command);
  return match ? { script: match[1]!.replace(/^["']|["']$/g, ''), rest: match[2] ?? '' } : null;
}

/** A command's args after its script, quotes off, up to the first shell operator. */
export function commandArgs(rest: string): string[] {
  const args: string[] = [];
  for (const raw of rest.match(/"[^"]*"|'[^']*'|\S+/g) ?? []) {
    if (SHELL_STOP.test(raw)) break;
    args.push(raw.replace(/^(["'])(.*)\1$/, '$2'));
  }
  return args;
}

function findActions(texts: ProposalText[], files: ReadonlySet<string>, keep: readonly KeptPath[], bundles: FoundBundle[]): Record<string, Action> {
  const calls: Call[] = [];
  for (const { text, foundIn } of texts) {
    for (const line of text.split('\n')) {
      const spans = [...line.matchAll(CODE_SPAN)].map((match) => match[1]!);
      if (isCommandLine(line)) spans.push(line.trim());
      for (const span of spans) {
        const call = parseCall(span.trim(), foundIn, files, keep, bundles);
        if (call) calls.push({ ...call, line: line.replace(/^[\s>*-]+|\*\*/g, '').trim() });
      }
    }
  }

  const byScript = new Map<string, Call[]>();
  for (const call of calls) byScript.set(call.run, [...(byScript.get(call.run) ?? []), call]);
  const actions: Record<string, Action> = {};
  for (const [run, list] of byScript) {
    const subs = [...new Set(list.map((call) => call.args[0]).filter((arg): arg is string => !!arg && /^[a-z][a-z-]*$/.test(arg)))];
    const groups = subs.length >= 2 ? subs.map((sub) => ({ sub, calls: list.filter((call) => call.args[0] === sub) })) : [{ sub: null, calls: list }];
    for (const { sub, calls: group } of groups) {
      const base = posix.basename(run).replace(/\.[^.]+$/, '');
      const name = actionName(sub ? `${base}-${sub}` : base, actions);
      if (!name) continue;
      const withArgs = group.filter((call) => call.args.length > 0);
      const args = commonPrefix((withArgs.length > 0 ? withArgs : group).map((call) => call.args));
      const inputs = [...new Set(args.flatMap((arg) => [...arg.matchAll(/\{\{inputs\.(\w+)\}\}/g)].map((match) => match[1]!)))];
      const title = `${titleOf(base)}${sub ? `: ${sub}` : ''}`.slice(0, 100);
      const kind = classify(base, sub);
      actions[name] = {
        title,
        description: group[0]!.line.slice(0, 500),
        run,
        ...(args.length > 0 ? { args } : {}),
        ...(inputs.length > 0 ? { inputs: Object.fromEntries(inputs.map((id) => [id, { type: 'text' as const, title: titleOf(id), required: true }])) } : {}),
        ...(kind === 'quick' ? { quick: true } : kind ? { gate: { kind, label: title } } : {}),
      };
      if (Object.keys(actions).length >= 30) return actions;
    }
  }
  return actions;
}

/** One command line in a code span: the script it runs (a kept source file) and its args as templates. */
function parseCall(span: string, foundIn: string, files: ReadonlySet<string>, keep: readonly KeptPath[], bundles: FoundBundle[]): Omit<Call, 'line'> | null {
  const command = commandScript(span);
  if (!command) return null;
  const token = command.script;
  if (!CODE_EXT.test(token) && !/^(?:\.\/)?bin\//.test(token)) return null;
  const bare = token.replace(/^\$\{?CLAUDE_PLUGIN_ROOT\}?\//, '').replace(/^(?:\.\/)+/, '');
  const candidates = [bare];
  if (/^\$\{?CLAUDE_SKILL_DIR\}?\//.test(token)) candidates.unshift(posix.join(posix.dirname(foundIn), token.replace(/^\$\{?CLAUDE_SKILL_DIR\}?\//, '')));
  else candidates.push(posix.normalize(posix.join(posix.dirname(foundIn), bare)));
  const source = candidates.find((path) => files.has(path));
  const run = source ? keptTarget(keep, source) : null;
  if (!run) return null;

  const args = commandArgs(command.rest).map((arg) => arg.replace(new RegExp(PLACEHOLDER, 'g'), (placeholder) => template(keyOf(placeholder), bundles)));
  if (args.some((arg) => /\{\{inputs\.(?![A-Za-z]\w{0,63}\}\})/.test(arg))) return null;
  return { run, args };
}

/** A placeholder as a template: a bundle's alias (`<post>`) is its item folder, keyed by the bundle's key input. */
function template(key: string, bundles: FoundBundle[]): string {
  const bundle = bundles.find((item) => item.name !== key && singular(item.name) === key);
  return bundle ? `${bundle.folder}/{{inputs.${bundle.key}}}` : `{{inputs.${key}}}`;
}

function classify(base: string, sub: string | null): 'quick' | 'publish' | 'send' | 'delete' | 'money' | null {
  const words = (text: string | null) => (text ?? '').toLowerCase().split(/[-_.\s]+/).filter(Boolean);
  const gate = (list: string[]) => GATES.find(([pattern]) => list.some((word) => pattern.test(word)))?.[1] ?? null;
  const checks = (list: string[]) => list.some((word) => CHECKS.test(word)) && !list.some((word) => CHANGES.test(word));
  const own = words(sub);
  const script = words(base);
  const kind = gate(own) ?? (checks(own) ? null : gate(script));
  if (kind) return kind;
  if (checks(own) || (!own.some((word) => CHANGES.test(word)) && checks(script))) return 'quick';
  return null;
}

function actionName(text: string, taken: Record<string, Action>): string | null {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  if (!ActionName.safeParse(base).success) return null;
  if (!(base in taken)) return base;
  for (let n = 2; n < 100; n++) {
    const name = `${base.slice(0, 37)}-${n}`;
    if (!(name in taken)) return name;
  }
  return null;
}

function commonPrefix(lists: string[][]): string[] {
  const [first = [], ...rest] = lists;
  let length = first.length;
  for (const list of rest) {
    let index = 0;
    while (index < length && list[index] === first[index]) index++;
    length = index;
  }
  return first.slice(0, length);
}
