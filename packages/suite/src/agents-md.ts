import { DEFAULT_WORKFLOW, type GateSpec } from '@halfdesk/types';
import type { Suite } from './load';

/** The markers of AGENTS.md's generated section: the app rewrites only what lies between them (M6d). */
export const GENERATED_START = '<!-- halfdesk:generated -->';
export const GENERATED_END = '<!-- /halfdesk:generated -->';

/** AGENTS.md with the markers it had before the rename to Halfdesk (`dashagent:generated`) written as today's. */
export function withCurrentMarkers(text: string): string {
  return text.replaceAll('<!-- dashagent:generated -->', GENERATED_START).replaceAll('<!-- /dashagent:generated -->', GENERATED_END);
}

/** Manifest text on one line, so it can't break the list or close the section early. */
const line = (text: string) => text.replace(/\s+/g, ' ').trim().replaceAll('<!--', '<! --').replaceAll('-->', '-- >');
const code = (text: string) => `\`${text.replaceAll('`', "'")}\``;
/** "`name` (Title)", or just "`name`" when the title only repeats it. */
const named = (name: string, title: string) => (title && title !== name ? `${code(name)} (${line(title)})` : code(name));
const sentence = (text: string | null) => (text?.trim() ? ` ${line(text).replace(/([^.!?])$/, '$1.')}` : '');

const gateWords: Record<GateSpec['kind'], string> = {
  approval: 'asks you first',
  money: 'asks you first: it spends money',
  publish: 'asks you first: it publishes',
  send: 'asks you first: it sends a message',
  delete: 'asks you first: it deletes',
};

function filesSection(suite: Suite): string[] {
  if (suite.bundles.length === 0 && suite.outputs.length === 0) return [];
  const lines = ['', '### Where files go'];
  for (const bundle of suite.bundles) {
    const facts = [`one folder per item at ${code(`${bundle.path}/`)}`];
    if (bundle.primary) facts.push(`shown first: ${code(bundle.primary)}`);
    facts.push(`fields: ${code(bundle.meta ?? 'meta.json')}${bundle.primary ? `, over ${code(bundle.primary)}'s frontmatter` : ''}`);
    if (bundle.collection) facts.push(`one row per item in the ${code(bundle.collection)} collection, keyed by ${code(bundle.key)}`);
    lines.push(`- **${line(bundle.title)}**: ${facts.join('; ')}.${sentence(bundle.description)}`);
    if (bundle.parts.length > 0) {
      lines.push('  Parts, in order. A resume starts at the first required part that is missing:');
      bundle.parts.forEach((part, index) => {
        const notes = [part.title !== part.file ? line(part.title) : null, part.by ? `by ${part.by}` : null, part.optional ? 'optional' : null].filter(Boolean);
        lines.push(`  ${index + 1}. ${code(part.file)}${notes.length > 0 ? `: ${notes.join(', ')}` : ''}`);
      });
    }
  }
  if (suite.outputs.length > 0) lines.push(`- **Other outputs**: ${suite.outputs.map(code).join(', ')}.`);
  return lines;
}

function collectionsSection(suite: Suite): string[] {
  if (suite.collections.length === 0) return [];
  return [
    '',
    '### Collections',
    'Read and write rows with the `records_*` tools, never by editing the files under `data/`.',
    ...suite.collections.map((collection) => {
      const key = collection.key ? `, keyed by ${code(collection.key)}` : '';
      const fields = collection.fields.map((field) => field.id).join(', ');
      return `- ${named(collection.name, collection.title)}${key}: ${fields}.${sentence(collection.description)}`;
    }),
  ];
}

function actionsSection(suite: Suite): string[] {
  if (suite.actions.length === 0) return [];
  return [
    '',
    '### Actions',
    ...suite.actions.map((action) => {
      const how = action.quick ? 'quick' : 'tracked';
      const gate = action.gate ? `; ${gateWords[action.gate.kind]}${action.gate.label ? ` (${line(action.gate.label)})` : ''}` : '';
      return `- ${named(action.name, action.title)}: ${how}${gate}.${sentence(action.description)}`;
    }),
  ];
}

function workflowsSection(suite: Suite): string[] {
  const saved = suite.workflows.filter((workflow) => workflow.id !== DEFAULT_WORKFLOW);
  if (saved.length === 0) return [];
  return [
    '',
    '### Workflows',
    ...saved.map((workflow) => {
      const agents = workflow.agents.length > 0 ? ` Uses ${workflow.agents.join(', ')}.` : '';
      return `- ${named(workflow.id, workflow.title)}:${sentence(workflow.description) || ' A saved task.'}${agents}`;
    }),
  ];
}

/** The generated section's lines, markers excluded. Deterministic: the manifest's order, no dates. */
function generatedLines(suite: Suite): string[] {
  const sections = [...filesSection(suite), ...collectionsSection(suite), ...actionsSection(suite), ...workflowsSection(suite)];
  return [
    '## This suite, from suite.yaml',
    'Halfdesk writes this section from `suite.yaml` and rewrites it when the suite changes: change `suite.yaml`, not this section.',
    ...(sections.length > 0 ? sections : ['', '`suite.yaml` declares no bundles, outputs, collections, actions or workflows yet.']),
  ];
}

/**
 * AGENTS.md with its generated section (where files go, the collections, the actions and the workflows) written
 * between the markers, so the prose around it never changes. With no section yet, it's appended at the end. The last
 * start marker counts, so a stray marker in the prose never swallows the text after it.
 */
export function writeGenerated(written: string, suite: Suite): string {
  const agentsMd = withCurrentMarkers(written);
  const eol = agentsMd.includes('\r\n') ? '\r\n' : '\n';
  const block = [GENERATED_START, ...generatedLines(suite), GENERATED_END].join(eol);
  const start = agentsMd.lastIndexOf(GENERATED_START);
  const end = start < 0 ? -1 : agentsMd.indexOf(GENERATED_END, start);
  if (end >= 0) return agentsMd.slice(0, start) + block + agentsMd.slice(end + GENERATED_END.length);
  if (agentsMd.length === 0) return block + eol;
  return agentsMd + (agentsMd.endsWith('\n') ? eol : eol + eol) + block + eol;
}
