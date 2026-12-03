import { stringify } from 'yaml';
import { suiteJsonSchema, type JsonSchema } from './schema';

/**
 * `REFERENCE.md`: the `suite.yaml` reference, rendered from `suiteJsonSchema()` so it can't drift from the manifest.
 * Each top-level key gets a heading; each object with a `title` (an input field, a gate, an action…) gets one section,
 * linked from wherever it's used. Only the intro and the minimal example are written here.
 */

/** The smallest useful `suite.yaml`; the schema test checks it. */
export const MINIMAL_EXAMPLE = `name: Tea notes
description: Writes short notes about a topic.
inputs:
  topic: { type: text, title: Topic, required: true }
`;

/** A worked example's `suite.yaml`, shown whole (without its comment lines) as the fuller example. */
export interface FullerExample {
  /** Where readers find it, such as `examples/blog/suite.yaml`. */
  path: string;
  text: string;
}

interface Section {
  title: string;
  node: JsonSchema;
  depth: number;
  order: number;
  usedBy: string[];
}

const isObject = (value: unknown): value is JsonSchema => typeof value === 'object' && value !== null && !Array.isArray(value);
const propertiesOf = (node: JsonSchema) => (isObject(node['properties']) ? (node['properties'] as Record<string, JsonSchema>) : {});
const requiredOf = (node: JsonSchema) => (Array.isArray(node['required']) ? (node['required'] as string[]) : []);
const membersOf = (node: JsonSchema) => (Array.isArray(node['anyOf']) ? (node['anyOf'] as JsonSchema[]) : []);
const rulesOf = (node: JsonSchema) => (Array.isArray(node['x-rules']) ? (node['x-rules'] as string[]) : []);
const examplesOf = (node: JsonSchema) => (Array.isArray(node['examples']) ? (node['examples'] as unknown[]) : []);
const textOf = (node: JsonSchema, key: string) => (typeof node[key] === 'string' ? (node[key] as string) : null);
const isSection = (node: JsonSchema) => textOf(node, 'title') !== null && (node['type'] === 'object' || membersOf(node).length > 0);
const code = (value: unknown) => `\`${typeof value === 'string' ? value : JSON.stringify(value)}\``;
const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
const upperFirst = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const plural = (count: number, word: string) => (count > 1 ? `${word}s` : word);

/** GitHub's heading anchors: lower case, punctuation dropped, spaces as hyphens. */
export const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

const link = (node: JsonSchema) => `[${textOf(node, 'title')}](#${slug(textOf(node, 'title')!)})`;

/** "a, b or c" */
export function wordList(words: string[], last: string): string {
  return words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`;
}

const TYPE_WORDS: Record<string, string> = { string: 'text', number: 'number', integer: 'whole number', boolean: 'true/false', null: 'null' };

/** A bound, or null: zod writes the safe-integer limits for an unbounded integer. */
const bound = (value: unknown) => (typeof value === 'number' && Math.abs(value) < Number.MAX_SAFE_INTEGER ? value : null);

/**
 * What a value is, in words: "text, up to 500 characters", "list of [Domain](#domain)", "map of [Action](#action)".
 * `brief` leaves out sizes, for a list's items.
 */
export function kindOf(node: JsonSchema, brief = false): string {
  if (isSection(node)) return link(node);
  const members = membersOf(node);
  if (members.length > 0) {
    const values = members.filter((member) => member['type'] !== 'null');
    const words = wordList(
      values.map((member) => kindOf(member, brief)),
      'or',
    );
    return values.length < members.length ? `${words}, or null` : words;
  }
  if ('const' in node) return code(node['const']);
  if (Array.isArray(node['type'])) return wordList(node['type'].map((type) => TYPE_WORDS[type as string] ?? String(type)), 'or');
  if (Array.isArray(node['enum'])) return `one of ${wordList(node['enum'].map(code), 'or')}`;
  switch (node['type']) {
    case 'string': {
      const [min, max] = [bound(node['minLength']), bound(node['maxLength'])];
      if (brief || (!min && !max)) return 'text';
      if (min && max) return `text, ${min}–${max} characters`;
      return max ? `text, up to ${max} characters` : 'text, not empty';
    }
    case 'number':
    case 'integer': {
      const noun = node['type'] === 'integer' ? 'whole number' : 'number';
      const [min, max] = [bound(node['minimum']), bound(node['maximum'])];
      if (brief || (min === null && max === null)) return noun;
      if (min !== null && max !== null) return `${noun}, ${min}–${max}`;
      return min !== null ? `${noun}, ${min} or more` : `${noun}, up to ${max}`;
    }
    case 'boolean':
      return 'true or false';
    case 'array': {
      const items = isObject(node['items']) ? node['items'] : {};
      const [min, max] = [bound(node['minItems']), bound(node['maxItems'])];
      const sizes = brief ? '' : `${min ? `, at least ${min}` : ''}${max ? `, up to ${max}` : ''}`;
      return `list of ${kindOf(items, true)}${sizes}`;
    }
    case 'object': {
      const keys = Object.keys(propertiesOf(node));
      if (keys.length > 0) return `\`{ ${keys.join(', ')} }\``;
      const values = node['additionalProperties'];
      if (!isObject(values)) return 'object';
      return Object.keys(values).length === 0 ? 'map of any values' : `map of ${kindOf(values, true)}`;
    }
  }
  return 'any value';
}

/** The pattern in words, for a value or a list's items: the regex's own message. */
function formatOf(node: JsonSchema): string | null {
  const target = node['type'] === 'array' && isObject(node['items']) ? node['items'] : node;
  const words = textOf(target, 'patternErrorMessage');
  if (words) return `Format: ${lowerFirst(words)}`;
  return textOf(target, 'pattern') ? `Format: matches \`${textOf(target, 'pattern')}\`.` : null;
}

/** A map's names in words. */
function namesOf(node: JsonSchema): string | null {
  const names = isObject(node['propertyNames']) ? node['propertyNames'] : null;
  const words = names && textOf(names, 'patternErrorMessage');
  return words ? `Names: ${lowerFirst(words)}` : null;
}

/** "optional · whole number, 1–86400 · default `600`" */
function summaryOf(node: JsonSchema, required: boolean): string {
  const fallback = 'default' in node ? `default ${code(node['default'])}` : null;
  return [required ? 'required' : 'optional', kindOf(node), fallback].filter(Boolean).join(' · ');
}

const yamlBlock = (value: unknown) => ['```yaml', stringify(value, { lineWidth: 0 }).trimEnd(), '```', ''];

/** A top-level key's examples, each as YAML under the key. */
function keyExampleLines(key: string, node: JsonSchema): string[] {
  const examples = examplesOf(node);
  if (examples.length === 0) return [];
  return [`${plural(examples.length, 'Example')}:`, '', ...examples.flatMap((example) => yamlBlock({ [key]: example }))];
}

/** An object's examples: plain values in a line, or each as YAML when one is an object. */
function objectExampleLines(node: JsonSchema): string[] {
  const examples = examplesOf(node);
  if (examples.length === 0) return [];
  const label = plural(examples.length, 'Example');
  if (!examples.some(isObject)) return [`${label}: ${examples.map(code).join(', ')}.`, ''];
  return [`${label}:`, '', ...examples.flatMap(yamlBlock)];
}

const ruleLines = (node: JsonSchema) => {
  const rules = rulesOf(node);
  return rules.length > 0 ? ['Rules:', '', ...rules.map((rule) => `- ${rule}`), ''] : [];
};

/**
 * An object's keys as a list: each with its summary, then its description and format on lines of their own (two
 * trailing spaces are Markdown's line break).
 */
function fieldLines(node: JsonSchema, indent: string): string[] {
  const required = requiredOf(node);
  return Object.entries(propertiesOf(node)).flatMap(([key, child]) => {
    const examples = examplesOf(child);
    const notes = isSection(child)
      ? []
      : [
          textOf(child, 'description'),
          namesOf(child),
          formatOf(child),
          examples.length > 0 ? `${plural(examples.length, 'Example')}: ${examples.map(code).join(', ')}.` : null,
        ];
    const lines = [`- **\`${key}\`** · ${summaryOf(child, required.includes(key))}`, ...notes.filter((note): note is string => !!note).map((note) => `  ${note}`)];
    return lines.map((line, index) => `${indent}${line}${index < lines.length - 1 ? '  ' : ''}`);
  });
}

/** Every titled object, once, with the paths that use it: top-level ones first, then the ones inside them. */
function collectSections(schema: JsonSchema): Section[] {
  const sections = new Map<string, Section>();
  const visit = (node: JsonSchema, path: string, depth: number) => {
    let inner = depth;
    if (isSection(node)) {
      const title = textOf(node, 'title')!;
      const known = sections.get(title);
      if (known && JSON.stringify(known.node) !== JSON.stringify(node)) {
        throw new Error(`"${title}" reads differently at ${path}: describe it on the object in manifest.ts, not where it's used.`);
      }
      const section = known ?? { title, node, depth, order: sections.size, usedBy: [] };
      sections.set(title, section);
      if (!section.usedBy.includes(path)) section.usedBy.push(path);
      inner = depth + 1;
    }
    for (const [key, child] of Object.entries(propertiesOf(node))) visit(child, `${path}.${key}`, inner);
    if (isObject(node['additionalProperties'])) visit(node['additionalProperties'], `${path}.<name>`, inner);
    if (isObject(node['items'])) visit(node['items'], path, inner);
    for (const member of membersOf(node)) visit(member, path, inner);
  };
  for (const [key, child] of Object.entries(propertiesOf(schema))) visit(child, key, 0);
  return [...sections.values()].sort((a, b) => a.depth - b.depth || a.order - b.order);
}

function topLevelLines(key: string, node: JsonSchema, required: boolean): string[] {
  const facts = [upperFirst(summaryOf(node, required)), namesOf(node), formatOf(node)].filter((fact): fact is string => !!fact);
  const lines = [`### \`${key}\``, '', facts.join('  \n'), ''];
  // An object with its own section is described there.
  if (isSection(node)) return lines;
  if (textOf(node, 'description')) lines.push(textOf(node, 'description')!, '');
  return [...lines, ...ruleLines(node), ...keyExampleLines(key, node)];
}

function sectionLines(section: Section): string[] {
  const { node } = section;
  const used = section.usedBy.map((path) => `[\`${path}\`](#${slug(path.split('.')[0]!)})`);
  const lines = [`### ${section.title}`, '', `Used in ${wordList(used, 'and')}.`, ''];
  if (textOf(node, 'description')) lines.push(textOf(node, 'description')!, '');
  const members = membersOf(node);
  if (members.length > 0) {
    lines.push('One of:', '');
    for (const member of members) {
      const format = formatOf(member);
      if (member['type'] === 'object') lines.push('- an object with:', ...fieldLines(member, '  '));
      else lines.push(`- ${kindOf(member)}${format ? `. ${format}` : ''}`);
    }
  } else {
    lines.push(...fieldLines(node, ''));
  }
  return [...lines, '', ...ruleLines(node), ...objectExampleLines(node)];
}

const withoutComments = (yaml: string) =>
  yaml
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')
    .trim();

export function suiteReference(fuller: FullerExample): string {
  const schema = suiteJsonSchema();
  const properties = propertiesOf(schema);
  const required = requiredOf(schema);
  const sections = collectSections(schema);
  const lines = [
    '<!-- Generated from packages/suite/src/manifest.ts by `pnpm --filter @halfdesk/cli run docs`. Edit the source, not this file. -->',
    '',
    '# suite.yaml reference',
    '',
    textOf(schema, 'description') ?? '',
    '',
    "- **Where it sits:** beside `AGENTS.md` (the SOP), `agents/` (the subagents) and `dashboard/` (the suite's own app). In a project with the developer's files at the top, that's `suite/suite.yaml`.",
    '- **Checked as you type:** editors complete and check it with `suite.schema.json` (JSON Schema draft-07), generated from the same source as this page.',
    "- **Rules** under a key are checks JSON Schema can't express. The app checks them when it loads the suite, and so does the CLI's `validate`.",
    "- **Files from the user's computer** land in `inbox/`, copied there when the user picks them in the app's Open dialog or drops them on the dashboard (AUTHORING.md, Files from outside the suite). No key declares it: actions, workflows and the dashboard read it like any folder.",
    '',
    'Rules for the whole file:',
    '',
    ...rulesOf(schema).map((rule) => `- ${rule}`),
    '',
    '## A minimal suite.yaml',
    '',
    '```yaml',
    MINIMAL_EXAMPLE.trimEnd(),
    '```',
    '',
    'With an `AGENTS.md` beside it, that is a whole suite: a run asks for a topic, and the orchestrator follows the SOP.',
    '',
    '## A fuller one',
    '',
    `The worked example \`${fuller.path}\`:`,
    '',
    '```yaml',
    withoutComments(fuller.text),
    '```',
    '',
    '## Top-level keys',
    '',
    Object.keys(properties)
      .map((key) => `[\`${key}\`](#${slug(key)})`)
      .join(' · '),
    '',
    ...Object.entries(properties).flatMap(([key, node]) => topLevelLines(key, node, required.includes(key))),
    '## Objects',
    '',
    sections.map((section) => `[${section.title}](#${slug(section.title)})`).join(' · '),
    '',
    ...sections.flatMap(sectionLines),
  ];
  const anchors = lines.filter((line) => /^#{1,6} /.test(line)).map((line) => slug(line.replace(/^#+ /, '')));
  const twice = anchors.find((anchor, index) => anchors.indexOf(anchor) !== index);
  if (twice) throw new Error(`Two headings share the anchor #${twice}: give one of them another title.`);
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
