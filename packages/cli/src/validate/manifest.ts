import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { detectSource } from '@dashagent/importer/dsuite';
import { Manifest, MANIFEST_FILE, OLDER_DASHAGENT, QUICK_GATED, RULES_FILE } from '@dashagent/suite';
import type { SuiteProblem } from '@dashagent/types';
import { isMap, isScalar, LineCounter, parseDocument } from 'yaml';
import type { Check, Problem } from '../problems';
import { problem, SEE_REFERENCE } from './problem';

/**
 * The manifest checks: whether the app reads the folder as a suite at all (a folder it doesn't goes to a paid import
 * agent), then `loadSuite`'s own problems (the zod schema, the cross-checks, the reservations), each with a fix.
 */

/** Top-level keys a suite's `suite.yaml` may have: v2's, and those M6d removed (they fail with their own message). */
const SUITE_KEYS = new Set([...Object.keys(Manifest.shape), 'steps', 'runner', 'coordinator', 'scripts', 'paidActions']);
const ABOUT_KEYS = new Set(['name', 'description', 'version', 'author', 'license']);
const YAML_FIX = 'Fix the YAML on this line: indent with spaces, put ": " after each key, and quote a value that holds ": " or " #".';

/**
 * Why the app wouldn't import this folder as a suite, or nothing when it would. The app sends any other folder to an
 * import agent, a paid run, so this is an error even when every other check passes.
 */
export async function detectionProblems(folder: string): Promise<Problem[]> {
  const result = await detectSource(folder);
  if (result.ok && result.detection.kind === 'suite') return [];
  // A suite that doesn't load: the app says so and stops, and loadSuite's problems say why.
  if (!result.ok && result.problems.length > 0) return [];
  const as = result.ok ? `as "${result.detection.kind}" (${result.detection.detectedBy})` : 'as nothing it can import';
  const why = await whyNotSuite(folder);
  return [
    problem(
      'error',
      'manifest',
      why.file,
      why.line,
      `The app wouldn't import this folder as an AI Suite: ${why.reason}. It would read it ${as} and send it to an import agent, a paid run.`,
      why.fix,
    ),
  ];
}

async function whyNotSuite(folder: string): Promise<{ file: string; line: number | null; reason: string; fix: string }> {
  const hasRules = existsSync(join(folder, RULES_FILE));
  if (!existsSync(join(folder, MANIFEST_FILE))) {
    return {
      file: '.',
      line: null,
      reason: "there's no suite.yaml",
      fix: `Add suite.yaml with at least name: ${hasRules ? 'beside AGENTS.md' : 'and the actions, collections or workflows it runs'}. ${SEE_REFERENCE}`,
    };
  }
  const text = (await readFile(join(folder, MANIFEST_FILE), 'utf8')).replace(/^﻿/, '');
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false });
  const first = doc.errors[0];
  if (first) return { file: MANIFEST_FILE, line: lines.linePos(first.pos[0]).line, reason: "suite.yaml isn't valid YAML", fix: YAML_FIX };
  const root = doc.contents;
  if (!isMap(root)) return { file: MANIFEST_FILE, line: 1, reason: "suite.yaml isn't a list of keys", fix: `Write suite.yaml as keys and values, starting with name:. ${SEE_REFERENCE}` };
  const keys = root.items.flatMap((item) => (isScalar(item.key) ? [{ name: String(item.key.value), line: lineOf(lines, item.key.range) }] : []));
  if (typeof doc.get('name') !== 'string') {
    return { file: MANIFEST_FILE, line: 1, reason: 'suite.yaml has no name', fix: "Add name: with the suite's name, as people read it, at the top of suite.yaml." };
  }
  const unknown = keys.filter((key) => !SUITE_KEYS.has(key.name));
  if (unknown.length > 0) {
    const names = unknown.map((key) => `"${key.name}"`).join(', ');
    return {
      file: MANIFEST_FILE,
      line: unknown[0]!.line,
      reason: `suite.yaml has ${unknown.length === 1 ? 'a key' : 'keys'} a suite doesn't have: ${names}`,
      fix: `Remove ${names} or fix the spelling. ${SEE_REFERENCE}`,
    };
  }
  if (!hasRules && keys.every((key) => ABOUT_KEYS.has(key.name))) {
    return {
      file: MANIFEST_FILE,
      line: 1,
      reason: "suite.yaml has only its name and about keys and there's no AGENTS.md beside it, so there's nothing to run",
      fix: 'Add AGENTS.md (the SOP the orchestrator follows), or declare actions, collections or workflows in suite.yaml.',
    };
  }
  return { file: MANIFEST_FILE, line: null, reason: "the app doesn't recognise its shape", fix: `Compare suite.yaml with the starting suite's. ${SEE_REFERENCE}` };
}

const lineOf = (lines: LineCounter, range: [number, number, number] | null | undefined) => (range ? lines.linePos(range[0]).line : null);

interface Rule {
  match: RegExp;
  check: Check;
  fix: (match: RegExpExecArray) => string;
}

/** `loadSuite`'s messages, by what they say: which check they belong to, and the fix. The first match wins. */
const RULES: Rule[] = [
  { match: /^Unknown key "([^"]+)/, check: 'manifest', fix: (m) => `Remove "${m[1]}" or fix its spelling. ${SEE_REFERENCE}` },
  { match: /^There is no agents\/([^ ]+)\.md\./, check: 'files', fix: (m) => `Add agents/${m[1]}.md (a subagent file), or remove "${m[1]}" from suite.yaml.` },
  {
    match: /^There is no MCP server "([^"]+)"/,
    check: 'files',
    fix: (m) => `Add the server "${m[1]}" to .mcp.json, or declare it under mcp: so the person links a shared server in setup.`,
  },
  { match: /^There is no collection "([^"]+)"/, check: 'manifest', fix: (m) => `Declare "${m[1]}" under collections:, or fix the name.` },
  { match: /^There is no (.+)\.$/, check: 'files', fix: (m) => `Create ${m[1]} in the suite folder, or point run: at a file that exists.` },
  {
    match: /can't be run: use a file of the suite/,
    check: 'actions',
    fix: () => 'Point run: at a script in the suite folder, outside .git, .dashagent, .claude, .codex, .opencode, .agents and node_modules.',
  },
  { match: /points outside the suite folder/, check: 'actions', fix: () => 'Move the script into the suite folder: a link that leads outside it is never run.' },
  { match: /^(\S+) isn't declared under keys\./, check: 'safety', fix: (m) => `Declare ${m[1]} under keys: in suite.yaml, or remove it from this list.` },
  { match: /^\{\{inputs\.([^}]+)\}\} names no input/, check: 'actions', fix: (m) => `Declare ${m[1]} under this action's inputs:, or fix the name in its args.` },
  { match: new RegExp(escape(QUICK_GATED)), check: 'safety', fix: () => 'Remove quick: true (a gated action runs tracked, with History), or remove the gate.' },
  { match: /can reserve keys or MCP servers/, check: 'safety', fix: () => 'Give it a money, publish, send or delete gate, or remove its keys: and mcp: lists.' },
  { match: /is already reserved by/, check: 'safety', fix: () => 'Reserve each key and MCP server for one action or subagent only.' },
  { match: /so it stays secret/, check: 'safety', fix: () => 'Remove secret: false from that key: a reserved key is always secret.' },
  { match: /which .+ reserves\. Reserve the server/, check: 'safety', fix: () => "Reserve the server for the same action or subagent as the key, or don't reserve the key." },
  { match: /^"default" is the SOP/, check: 'manifest', fix: () => 'Rename the workflow: "default" is AGENTS.md itself.' },
  { match: /^Nothing to run/, check: 'manifest', fix: () => 'Add AGENTS.md (the SOP) beside suite.yaml, or a workflow under workflows:.' },
  { match: /is reserved for run outcomes/, check: 'manifest', fix: () => 'Rename the collection: "outcomes" holds what people record on runs.' },
  { match: /^The key "([^"]+)" isn't one of the fields/, check: 'manifest', fix: (m) => `Add the field "${m[1]}" to the collection, or set key: to one of its fields.` },
  { match: /is already a setup field/, check: 'manifest', fix: () => 'Rename the parameter, or remove the setup field.' },
  {
    match: new RegExp(escape(OLDER_DASHAGENT)),
    check: 'manifest',
    fix: () => `Move to suite.yaml v2: steps, runner, coordinator, scripts and paidActions are gone; use AGENTS.md, actions: and workflows:. ${SEE_REFERENCE}`,
  },
  { match: /^Not an AI Suite/, check: 'manifest', fix: () => `Add suite.yaml with a name, and AGENTS.md, the SOP. ${SEE_REFERENCE}` },
  { match: /^This JSON is invalid/, check: 'files', fix: () => 'Fix the JSON syntax in this file.' },
  { match: /^Frontmatter:/, check: 'files', fix: () => 'Fix the YAML frontmatter between the --- lines at the top of the file.' },
  { match: /^An action runs either a file/, check: 'actions', fix: () => 'Give the action run: (a script) or mcp: (one MCP tool), not both.' },
  {
    match: /^(?:[\w.-]+\.)?([\w-]+)\.([^.:]+): Invalid key in record/,
    check: 'manifest',
    fix: (m) => `Rename "${m[2]}": ${NAME_RULES[m[1]!] ?? 'the name breaks the naming rule for this list.'} ${SEE_REFERENCE}`,
  },
  {
    match: /^([\w.-]+): Invalid option: expected one of (.+)$/,
    check: 'manifest',
    fix: (m) => `Set ${m[1]} to one of: ${m[2]!.split('|').map((option) => option.replace(/^"|"$/g, '')).join(', ')}.`,
  },
  {
    match: /^([\w.-]*):? ?Unrecognized keys?: (.+)$/,
    check: 'manifest',
    fix: (m) => `Remove ${m[2]} or fix its spelling${m[1] ? ` under ${m[1]}` : ''}: unknown keys are errors. ${SEE_REFERENCE}`,
  },
  { match: /^([\w.-]+): /, check: 'manifest', fix: (m) => `Fix the value of ${m[1]} as the message says. ${SEE_REFERENCE}` },
];

/** The naming rule of each named list in `suite.yaml` (zod reports a bad name only as "Invalid key in record"). */
const SLUG_RULE = 'use lowercase letters, digits and -, starting with a letter (up to 40).';
const FIELD_RULE = 'ids start with a letter, then letters, digits and _ (no -).';
const NAME_RULES: Record<string, string> = {
  actions: `action names ${SLUG_RULE}`,
  collections: `collection names ${SLUG_RULE}`,
  workflows: `workflow ids ${SLUG_RULE}`,
  bundles: 'bundle names use lowercase letters, digits and - (up to 40).',
  keys: 'key names use letters, digits and _, not starting with a digit, and not a name the system uses (PATH, HOME, TEMP…).',
  agents: 'subagent names use letters, digits, - and _ (up to 64), as in agents/<name>.md.',
  mcp: 'MCP server names use lowercase letters, digits, - and _; "dashagent" is the app\'s own.',
  inputs: `input ${FIELD_RULE}`,
  fields: `field ${FIELD_RULE}`,
  setup: `setup field ${FIELD_RULE}`,
  parameters: `parameter ${FIELD_RULE}`,
  outcomes: `outcome ${FIELD_RULE}`,
};

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `loadSuite`'s problems as findings. A YAML syntax error (the manifest didn't parse at all) gets the YAML fix; other
 * messages are matched to their check and fix, and the rest keep the manifest check with a pointer to the reference.
 */
export function loadProblems(problems: SuiteProblem[], manifestText: string | null): Problem[] {
  const yamlBroken = manifestText !== null && parseDocument(manifestText, { prettyErrors: false, uniqueKeys: true }).errors.length > 0;
  return problems.map(({ file, line, message }) => {
    if (yamlBroken && file === MANIFEST_FILE) return problem('error', 'manifest', file, line, message, YAML_FIX);
    for (const rule of RULES) {
      const match = rule.match.exec(message);
      if (match) return problem('error', rule.check, file, line, message, rule.fix(match));
    }
    return problem('error', 'manifest', file, line, message, file === MANIFEST_FILE ? `Change suite.yaml as the message says. ${SEE_REFERENCE}` : 'Change this file as the message says.');
  });
}
