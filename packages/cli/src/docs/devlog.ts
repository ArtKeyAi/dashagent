import { basename } from 'node:path';
import { DEV_LOG_MAX_LINES } from '@dashagent/host';
import { kindOf, type JsonSchema } from '@dashagent/suite/docs';
import { DEV_LOG_SUMMARY, DEV_LOG_VERSION, DevLogEntry } from '@dashagent/types';
import { z } from 'zod';
import { CLI_NAME, DEV_DIR } from '../names';
import { devPaths } from '../project';

/** `docs/dev-log.md`, from `devlog.ts`'s zod schema: each entry type and field with its `.meta()` description. */

const COMMON = ['v', 't', 'source', 'type'];

const propertiesOf = (node: JsonSchema) => (node['properties'] ?? {}) as Record<string, JsonSchema>;
/** Sizes are left out: the summaries' limit is said once, above. Two trailing spaces are Markdown's line break. */
const fieldLine = (name: string, node: JsonSchema) => `- **\`${name}\`** · ${kindOf(node, true)}  \n  ${String(node['description'] ?? '')}`;

export function devLogDoc(): string {
  const union = z.toJSONSchema(DevLogEntry, { target: 'draft-7', io: 'input', unrepresentable: 'any' }) as JsonSchema;
  const entries = (union['oneOf'] ?? union['anyOf']) as JsonSchema[];
  const typeOf = (entry: JsonSchema) => String(propertiesOf(entry)['type']!['const']);
  const paths = devPaths({ root: '.', suite: '.', dev: DEV_DIR });
  const [devLog, appLog] = [paths.devLog, paths.appLog].map((path) => `${DEV_DIR}/${basename(path)}`);
  const first = propertiesOf(entries[0]!);
  const lines = [
    '<!-- Generated from packages/types/src/devlog.ts by `pnpm --filter @dashagent/cli run docs`. Edit the schema, not this file. -->',
    '',
    '# The developer log',
    '',
    `\`${CLI_NAME} dev\` and the app's developer mode write what happens to a log in your project, one JSON object per line, so your coding agent reads what you'd see:`,
    '',
    `- \`${devLog}\`: written by \`${CLI_NAME} dev\` (\`source: "dev"\`). Read it with \`${CLI_NAME} log\`.`,
    `- \`${appLog}\`: written by the app's developer mode (\`source: "app"\`). Read it with \`${CLI_NAME} log --app\`.`,
    '',
    `\`${DEV_DIR}/\` sits at the top of the project, beside \`package.json\` (for a suite with no project around it, in the suite folder). An import never takes it into a suite, and a project from \`${CLI_NAME} new\` keeps it out of git. Each log keeps its last ${DEV_LOG_MAX_LINES.toLocaleString('en-US')} lines.`,
    '',
    `- **No key values, ever.** Writers replace every key's value before a line is written; \`net\` entries name the keys sent, never their values.`,
    `- **Summaries:** params, results, inputs and console lines are JSON cut to ${DEV_LOG_SUMMARY} characters, ending in "…" when cut.`,
    '- **Every field is always there:** a value that is missing is null.',
    `- **Version:** this is format ${DEV_LOG_VERSION}, in every entry's \`v\`.`,
    '',
    '## Every entry',
    '',
    ...COMMON.map((name) => fieldLine(name, name === 'type' ? { enum: entries.map(typeOf), description: 'The entry type: one of the sections below.' } : first[name]!)),
    '',
    '## Entry types',
    '',
    entries.map((entry) => `[\`${typeOf(entry)}\`](#${typeOf(entry)})`).join(' · '),
    '',
    ...entries.flatMap((entry) => [
      `### \`${typeOf(entry)}\``,
      '',
      String(entry['description'] ?? ''),
      '',
      ...Object.entries(propertiesOf(entry))
        .filter(([name]) => !COMMON.includes(name))
        .map(([name, node]) => fieldLine(name, node)),
      '',
    ]),
  ];
  return `${lines.join('\n').trimEnd()}\n`;
}
