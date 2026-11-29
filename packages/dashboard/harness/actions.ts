import type { ActionInfo, ActionResult, InputValues } from '@dashagent/types';

/**
 * M6d's actions for the harness: the fake suite's declared actions, and what a quick one answers. A tracked one is a
 * run the fake host plays (`fake-host.ts`); a gated one waits at `action:<name>#1` for the app's approval sheet.
 */

const field = (id: string, title: string, required = true) => ({ id, type: 'text' as const, title, description: null, required, default: null, options: [] });

export const demoActions: ActionInfo[] = [
  {
    name: 'check-post',
    title: 'Check post',
    description: 'Checks a post for broken links and a missing meta description.',
    kind: 'script',
    inputs: [field('slug', 'Post')],
    quick: true,
    gate: null,
  },
  {
    name: 'refresh-serp',
    title: 'Refresh search results',
    description: 'Fetches the top results for a post’s keyword again.',
    kind: 'script',
    inputs: [field('slug', 'Post')],
    quick: false,
    gate: null,
  },
  {
    name: 'publish',
    title: 'Publish the post',
    description: 'Publishes a finished post to the blog.',
    kind: 'mcp',
    server: 'blog',
    tool: 'publish_post',
    inputs: [field('slug', 'Post')],
    quick: false,
    gate: { kind: 'publish', label: 'Publish the post to the blog', cost: null },
  },
];

/** A quick action's answer, as its script would print it. */
export function quickResult(name: string, inputs: InputValues): Extract<ActionResult, { kind: 'quick' }> {
  const slug = typeof inputs.slug === 'string' ? inputs.slug : 'the post';
  return {
    kind: 'quick',
    ok: true,
    summary: `${name === 'check-post' ? 'Checked' : 'Ran'} ${slug}: 2 broken links.`,
    output: { links: 14, broken: 2, meta_description: 'present' },
    records: 0,
    error: null,
  };
}
