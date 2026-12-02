import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENERATED_END, GENERATED_START, writeGenerated } from './agents-md';
import { loadSuite, type Suite } from './load';

async function blog(): Promise<{ suite: Suite; prose: string }> {
  const folder = join(import.meta.dirname, '..', 'examples', 'blog');
  const result = await loadSuite(folder);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return { suite: result.suite, prose: await readFile(join(folder, 'AGENTS.md'), 'utf8') };
}

describe('writeGenerated', () => {
  it('appends the section once, and a second pass changes nothing', async () => {
    const { suite, prose } = await blog();
    const once = writeGenerated(prose, suite);
    expect(once.startsWith(prose)).toBe(true);
    expect(once.split(GENERATED_START)).toHaveLength(2);
    expect(writeGenerated(once, suite)).toBe(once);

    const section = once.slice(once.indexOf(GENERATED_START));
    expect(section).toContain('`posts/{slug}/`');
    expect(section).toContain('2. `01-serp.json`: Research, by research');
    expect(section).toContain('`images/fig-*.webp`: Figures, optional');
    expect(section).toContain('`publish` (Publish post): tracked; asks you first: it publishes (Publish the post on the blog).');
    expect(section).toContain('`check-post` (Check post): quick.');
    expect(section).toContain('`refresh-post` (Refresh a post)');
    expect(section).toContain('`topics` (Topics), keyed by `slug`');
  });

  it('rewrites only between the markers, leaving the prose byte-identical', async () => {
    const { suite } = await blog();
    const before = '# SOP\r\n\r\nMy prose, with $& and `code`.\r\n';
    const after = '\r\n## After\r\nMore prose  \r\n\r\n';
    const text = `${before}${GENERATED_START}\r\nstale\r\n${GENERATED_END}${after}`;
    const written = writeGenerated(text, suite);
    expect(written.startsWith(`${before}${GENERATED_START}\r\n## This suite`)).toBe(true);
    expect(written.endsWith(`${GENERATED_END}${after}`)).toBe(true);
    expect(written).not.toContain('stale');
    expect(written.slice(written.indexOf(GENERATED_START), written.indexOf(GENERATED_END)).replaceAll('\r\n', '')).not.toContain('\n');
    expect(writeGenerated(written, suite)).toBe(written);
  });

  it('rewrites a section written before the rename to Halfdesk in place, with the new markers', async () => {
    const { suite } = await blog();
    const written = writeGenerated('# SOP\n\n<!-- dashagent:generated -->\nstale\n<!-- /dashagent:generated -->\n', suite);
    expect(written.startsWith(`# SOP\n\n${GENERATED_START}\n## This suite`)).toBe(true);
    expect(written).not.toMatch(/stale|dashagent/);
    expect(written.split(GENERATED_START)).toHaveLength(2);
  });

  it('never lets a stray start marker in the prose swallow what follows it', async () => {
    const { suite } = await blog();
    const text = `Intro\n${GENERATED_END}\nkept\n${GENERATED_START}\nkept too\n`;
    const once = writeGenerated(text, suite);
    expect(once.startsWith(text)).toBe(true);
    expect(writeGenerated(once, suite)).toBe(once);
  });
});
