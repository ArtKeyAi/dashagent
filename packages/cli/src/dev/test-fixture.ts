import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A small suite for the dev tests, in a new temp folder: a collection, a bundle, a quick and a gated script action, a workflow. */

const FILES: Record<string, string> = {
  'suite.yaml': `name: Fixture
description: A small suite for the dev host's tests.
keys:
  API_TOKEN: { title: API token }
  SHIP_TOKEN: { title: Ship token }
domains: [127.0.0.1]
actions:
  tally:
    title: Tally
    run: scripts/tally.mjs
    args: ['{{inputs.name}}']
    inputs:
      name: { type: text, title: Name, required: true }
    quick: true
  ship:
    title: Ship
    run: scripts/ship.mjs
    gate: { kind: send, label: Ship it }
    keys: [SHIP_TOKEN]
collections:
  items:
    title: Items
    key: name
    fields:
      name: { type: text, title: Name, required: true }
      count: { type: number, title: Count }
      done: { type: toggle, title: Done }
      state: { type: choice, title: State, options: [new, old], default: new }
      notes: { type: longText, title: Notes }
bundles:
  notes:
    title: Notes
    path: notes/{slug}
    primary: note.md
    parts:
      - note.md
workflows:
  write:
    title: Write
    instructions: Have the writer write.
    agents: [writer]
`,
  'AGENTS.md': '# Fixture\n\nRun the writer.\n',
  'agents/writer.md': '---\nname: writer\ndescription: Writes the notes.\n---\nWrite a note.\n',
  'data/items.json': JSON.stringify([{ name: 'first', count: 1 }]),
  'notes/hello/note.md': '---\ntitle: Hello\n---\nThe first note.\n',
  'scripts/tally.mjs': `import { appendFileSync, readFileSync } from 'node:fs';
const name = process.argv[2];
const rows = JSON.parse(readFileSync(process.env.DASHAGENT_RECORDS_IN, 'utf8')).items ?? [];
appendFileSync(process.env.DASHAGENT_RECORDS_OUT, JSON.stringify({ collection: 'items', op: 'upsert', id: name, fields: { name, count: rows.length } }) + '\\n');
console.log('RESULT: ok - tallied ' + name + ' with ' + process.env.API_TOKEN);
`,
  'scripts/ship.mjs': `import { appendFileSync } from 'node:fs';
appendFileSync(process.env.DASHAGENT_RECORDS_OUT, JSON.stringify({ collection: 'items', op: 'upsert', id: 'shipped', fields: { name: 'shipped', done: true } }) + '\\n');
console.log('RESULT: ok - shipped ' + (process.env.SHIP_TOKEN ? 'with its token' : 'without its token'));
`,
};

export function fixtureSuite(): string {
  const folder = mkdtempSync(join(tmpdir(), 'dash-fixture-'));
  for (const [path, text] of Object.entries(FILES)) {
    const full = join(folder, ...path.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  return folder;
}

/** Waits until `check` is true (polling), or fails after `ms`. */
export async function until(check: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('Timed out waiting.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
