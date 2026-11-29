import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { afterAll, describe, expect, it } from 'vitest';
import { copySource } from './copy';
import { detectSource } from './detect';
import { finishImport } from './finish';
import { readSource } from './read';
import { cleanTemps, tempDir } from './test-helpers';

/**
 * M6d: the importer on agent projects shaped like the old blog and the sales kit, with no import agent (the baseline
 * is the draft): bundles and outputs from the folders the texts write, helper scripts as actions, MCP needs named only
 * in prose, outside wording rewritten, and a SKILL.md with an unquoted colon.
 */

afterAll(cleanTemps);

async function importProject(files: Record<string, string>, name: string) {
  const dir = await tempDir();
  const source = join(dir, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(source, path, '..'), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  const copyDir = join(dir, 'src');
  const copy = await copySource({ type: 'folder', path: source }, copyDir);
  const detected = await detectSource(copyDir);
  if (!detected.ok) throw new Error(detected.message);
  const summary = await readSource(copyDir, detected.detection, { name, copy, sourceDir: source });
  const stage = join(dir, 'stage');
  const result = await finishImport({ summary, draft: summary.baseline, copy, source: copyDir, stage });
  if (!result.ok) throw new Error(result.problems.join('\n'));
  const manifest = parse(readFileSync(join(stage, 'suite.yaml'), 'utf8')) as Record<string, any>;
  return { summary, result, stage, manifest, source };
}

const agent = (name: string, body: string) => `---\nname: ${name}\ndescription: The ${name} stage.\n---\n${body}\n`;

describe('the importer on a blog-shaped project', async () => {
  const blog = await importProject(
    {
      'AGENTS.md': [
        '# Blog',
        '',
        'Each post lives in `posts/<slug>/`. Resume from the first missing file: `<post>/request.json`, `<post>/01-serp.json`,',
        '`<post>/03-draft.md`, then `<post>/post.md` and `<post>/meta.json`.',
        '',
        'Run `node helpers/blog-check.mjs <slug>` after polish.',
        'Publish with `node helpers/blog-publish.mjs push <slug> --dry-run`, then `node helpers/blog-publish.mjs push <slug> --status published`,',
        'and check it with `node helpers/blog-publish.mjs verify <slug>`.',
      ].join('\n'),
      '.claude/agents/research.md': agent(
        'research',
        [
          'Skim `<blog>/context.md` first.',
          '- **`node helpers/ai-fanout.mjs "<post>"`** for the fan-out. Run it from the repo root (the folder above `<blog>`).',
          '- **TinyFish** (`search`, `fetch_content`) to resolve and check URLs.',
          '- **Exa** (`web_search_exa`, `web_fetch_exa`) only when TinyFish fails or returns nothing useful.',
          'Write `<post>/01-serp.json`.',
        ].join('\n'),
      ),
      '.claude/agents/write.md': agent('write', 'Write `<post>/03-draft.md` from the research. Check facts with TinyFish `search`.'),
      '.claude/agents/polish.md': agent('polish', 'Edit the draft, then save `<post>/post.md` and `<post>/meta.json`.'),
      'helpers/blog-check.mjs': 'console.log("ok");\n',
      'helpers/blog-publish.mjs': 'console.log("published");\n',
      'helpers/ai-fanout.mjs': 'console.log("fanned out");\n',
      'context.md': 'What the product is.\n',
    },
    'blog',
  );

  it('proposes the posts bundle, its parts in order, and who writes each', () => {
    expect(blog.manifest.bundles).toEqual({
      posts: {
        title: 'Posts',
        path: 'posts/{slug}',
        primary: 'post.md',
        meta: 'meta.json',
        parts: ['request.json', { file: '01-serp.json', by: 'research' }, { file: '03-draft.md', by: 'write' }, { file: 'post.md', by: 'polish' }],
      },
    });
  });

  it('turns the helper scripts the texts run into actions: a check is quick, a push is gated', () => {
    const { actions } = blog.manifest;
    expect(actions['blog-check']).toMatchObject({ run: 'helpers/blog-check.mjs', args: ['{{inputs.slug}}'], quick: true, inputs: { slug: { type: 'text', required: true } } });
    expect(actions['blog-publish-push']).toMatchObject({ run: 'helpers/blog-publish.mjs', args: ['push', '{{inputs.slug}}'], gate: { kind: 'publish' } });
    expect(actions['blog-publish-push'].quick).toBeUndefined();
    expect(actions['blog-publish-verify']).toMatchObject({ args: ['verify', '{{inputs.slug}}'], quick: true });
    // `<post>` is the bundle's item folder, so the fan-out takes the post's slug.
    expect(actions['ai-fanout']).toMatchObject({ run: 'helpers/ai-fanout.mjs', args: ['posts/{{inputs.slug}}'] });
    expect(actions['ai-fanout'].quick).toBeUndefined();
    expect(actions['ai-fanout'].gate).toBeUndefined();
    expect(blog.result.review.actions.map((action) => action.name).sort()).toEqual(['ai-fanout', 'blog-check', 'blog-publish-push', 'blog-publish-verify']);
  });

  it('makes MCP servers named only in prose into needs; a fallback is optional', () => {
    expect(blog.manifest.mcp).toEqual({ exa: { required: false }, tinyfish: {} });
    const needs = blog.result.review.mcpNeeds ?? [];
    expect(needs.find((need) => need.name === 'tinyfish')).toMatchObject({ required: true, tools: ['search', 'fetch_content'], metBy: 'none' });
    expect(needs.find((need) => need.name === 'exa')).toMatchObject({ required: false, tools: ['web_search_exa', 'web_fetch_exa'] });
  });

  it('rewrites instructions that point outside the suite to its own folder, and the review lists each', () => {
    const research = readFileSync(join(blog.stage, 'agents', 'research.md'), 'utf8');
    expect(research).toContain('Run it from the suite folder.');
    expect(research).toContain('Skim `context.md` first.');
    expect(research).not.toMatch(/repo root|folder above|<blog>/);
    const notes = blog.result.review.notes.join('\n');
    expect(notes).toContain('agents/research.md: "the repo root (the folder above `<blog>`)" became "the suite folder"');
    expect(notes).toContain('agents/research.md: "<blog>/" was dropped');
    expect(notes).toContain('Bundle posts: one folder per item at posts/{slug}, shown as post.md, with 4 parts.');
    // The SOP stays in AGENTS.md: no saved tasks.
    expect(blog.manifest.workflows).toBeUndefined();
  });
});

describe('the importer on a sales-shaped project (skills only)', async () => {
  const sales = await importProject(
    {
      '.claude/skills/account-research/SKILL.md': [
        '---',
        'name: account-research',
        'description: A one-page brief on an account: who they are, open deals and recent threads.',
        '---',
        'Look the account up with HubSpot (`search_contacts`, `get_company`).',
        'Save the brief to `reports/<date>-<account>-brief.md` with frontmatter. Compare it with Exa results if you like.',
      ].join('\n'),
      '.claude/skills/draft-outreach/SKILL.md': [
        '---',
        'name: draft-outreach',
        'description: "Drafts an email to a contact and sends it after approval."',
        '---',
        'Draft the email, then send it with Gmail `send_email` once the user approves.',
      ].join('\n'),
      'reports/2026-11-20-acme-brief.md': '---\naccount: Acme\n---\n# Acme\n',
    },
    'sales',
  );

  it('reads a SKILL.md with an unquoted colon and writes its frontmatter quoted, so the suite loads', () => {
    expect(sales.summary.skills.find((skill) => skill.name === 'account-research')?.description).toBe('A one-page brief on an account: who they are, open deals and recent threads.');
    expect(sales.result.build.suite.declares.skills.find((skill) => skill.name === 'account-research')?.description).toContain('who they are');
    expect(sales.result.review.notes.join('\n')).toContain('skills/account-research/SKILL.md: its frontmatter had an unquoted colon');
  });

  it('proposes reports/*.md as outputs, and prose MCP needs, never a bare name in a sentence', () => {
    expect(sales.manifest.outputs).toEqual(['reports/*.md']);
    expect(sales.manifest.bundles).toBeUndefined();
    expect(Object.keys(sales.manifest.mcp ?? {}).sort()).toEqual(['gmail', 'hubspot']);
    expect(sales.manifest.actions).toBeUndefined();
  });
});
