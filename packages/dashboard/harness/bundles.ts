import type { BundleDetail, BundleItem, BundlePart, DashboardFile, DocumentInfo } from '@dashagent/types';
import { globRegExp } from '../src/check/paths';

/**
 * M6d's bundles for the harness (`bundles.html`): a blog's post folders held in memory, and the fake host's
 * `documents.get`, `bundles.list` and `bundles.get` over them, worked out the way `@dashagent/suite` does it on disk
 * (parts by glob, done out of required parts, the first missing one as next, the title from the fields). "worst"
 * feeds BundleView break-ui data: long names, missing fields, an item with no parts and one with forty.
 */

export type BundleData = 'demo' | 'worst' | 'empty';

export interface HarnessBundle {
  name: string;
  title: string;
  /** `posts/{slug}`: the key is the folder under `posts/`. */
  folder: string;
  primary: string | null;
  parts: Array<{ file: string; title: string; optional: boolean }>;
}

export interface BundleState {
  bundles: HarnessBundle[];
  files: Map<string, string>;
  /** When each file last changed. */
  times: Map<string, number>;
}

const minute = 60_000;

const posts: HarnessBundle = {
  name: 'posts',
  title: 'Posts',
  folder: 'posts',
  primary: 'post.md',
  parts: [
    { file: 'request.json', title: 'Request', optional: false },
    { file: '01-serp.json', title: 'Research', optional: false },
    { file: '02-brief.json', title: 'Brief', optional: false },
    { file: '03-draft.md', title: 'Draft', optional: false },
    { file: 'post.md', title: 'Post', optional: false },
    { file: 'images/cover.*', title: 'Cover', optional: false },
    { file: 'images/fig-*', title: 'Figures', optional: true },
  ],
};

const serp = JSON.stringify(
  {
    keyword: 'best running shoes',
    results: Array.from({ length: 12 }, (_, index) => ({ rank: index + 1, title: `Result ${index + 1}`, url: `https://example.com/shoes/${index + 1}` })),
  },
  null,
  2,
);

const post = `---
keyword: best running shoes
article_type: guide
---
## How to pick running shoes

Start with **fit**, not the brand. Your foot swells over a run, so try shoes on in the evening and leave a thumb's width
in front of your longest toe.

![The cover](images/cover.svg)

### Cushioning

| Runner | Cushioning | Drop |
|---|---|---|
| Light, short runs | Low | 4–6 mm |
| Long runs | High | 8–10 mm |

Look for \`stack height\` on the label, and read [the fitting guide](https://example.com/fit).
`;

function demoFiles(): Array<[string, string]> {
  const best = 'posts/best-running-shoes';
  const trail = 'posts/trail-shoes-for-beginners';
  return [
    [`${best}/request.json`, '{ "keyword": "best running shoes", "article_type": "guide" }'],
    [`${best}/01-serp.json`, serp],
    [`${best}/02-brief.json`, '{ "angle": "fit first", "words": 1200 }'],
    [`${best}/03-draft.md`, '## Draft\n\nFit first.\n'],
    [`${best}/post.md`, post],
    [
      `${best}/meta.json`,
      JSON.stringify({ title: 'Best running shoes for 2027', meta_title: 'Best running shoes (2027 guide)', meta_description: 'How to pick running shoes that fit, with cushioning and drop explained.', url: 'https://blog.example.com/best-running-shoes/', words: 1240, published: false, reviewer: null }),
    ],
    [`${best}/images/cover.svg`, '<svg/>'],
    [`${best}/images/fig-1.svg`, '<svg/>'],
    [`${best}/images/fig-2.svg`, '<svg/>'],
    [`${best}/notes/sources.txt`, 'Fit guide, two brand catalogues, a podiatrist interview.'],
    [`${trail}/request.json`, '{ "keyword": "trail shoes for beginners" }'],
    [`${trail}/01-serp.json`, '{ "results": [] }'],
    [`${trail}/meta.json`, '{ "title": "Trail shoes for beginners" }'],
    ['posts/marathon-taper/request.json', '{ "keyword": "marathon taper" }'],
  ];
}

const words = (count: number) => Array.from({ length: count }, (_, index) => ['stride', 'cadence', 'pronation', 'midsole', 'outsole', 'heel-to-toe'][index % 6]).join(' ');

function worstFiles(): Array<[string, string]> {
  const long = 'posts/the-absolutely-definitive-and-exhaustively-researched-guide-to-choosing-running-shoes-for-every-kind-of-runner-2027';
  const meta = {
    title: `The absolutely definitive guide to ${words(40)}`,
    meta_title: '',
    meta_description: words(90),
    url: `https://blog.example.com/${'very-long-unbreakable-path-segment-'.repeat(8)}`,
    canonical_url_for_the_syndicated_copy_on_the_partner_site: 'https://partner.example.org/a',
    words: 1234567,
    score: -0.000123,
    tags: Array.from({ length: 30 }, (_, index) => `tag-${index}`),
    reviewer: null,
    nested: { a: 1, b: [1, 2, 3] },
    ...Object.fromEntries(Array.from({ length: 16 }, (_, index) => [`extra_field_${index}`, index % 3 === 0 ? null : `value ${index}`])),
  };
  return [
    [`${long}/request.json`, '{}'],
    [`${long}/meta.json`, JSON.stringify(meta)],
    [`${long}/post.md`, `## ${words(30)}\n\n${words(400)}\n\n${'x'.repeat(500)}\n`],
    ...Array.from({ length: 40 }, (_, index): [string, string] => [`${long}/images/fig-${index}-${'wide-figure-name-'.repeat(3)}.svg`, '<svg/>']),
    ...Array.from({ length: 30 }, (_, index): [string, string] => [`${long}/data/${'deeply/nested/'.repeat(4)}file-with-a-long-name-${index}-${'x'.repeat(40)}.csv`, 'a,b\n1,2\n']),
    ['posts/x/request.json', '{}'],
    ['notes/empty-note/note.md', ''],
    ['chapters/one/c00.md', '# Chapter zero'],
  ];
}

/** A bundle with no parts, and one with forty, for "worst". */
const notes: HarnessBundle = { name: 'notes', title: 'Notes', folder: 'notes', primary: 'note.md', parts: [] };
const chapters: HarnessBundle = {
  name: 'chapters',
  title: 'Chapters',
  folder: 'chapters',
  primary: 'c00.md',
  parts: Array.from({ length: 40 }, (_, index) => ({ file: `c${String(index).padStart(2, '0')}.md`, title: `Chapter ${index} ${index % 7 === 0 ? words(12) : ''}`.trim(), optional: index % 5 === 4 })),
};

export function bundleState(data: BundleData): BundleState {
  const entries = data === 'demo' ? demoFiles() : data === 'worst' ? worstFiles() : [];
  const now = Date.now();
  return {
    bundles: data === 'worst' ? [posts, notes, chapters] : [posts],
    files: new Map(entries),
    times: new Map(entries.map(([path], index) => [path, now - (index + 1) * 7 * minute])),
  };
}

/** Writes a file, as a run would. */
export function writeFile(state: BundleState, path: string, text: string): void {
  state.files.set(path, text);
  state.times.set(path, Date.now());
}

function splitFrontMatter(text: string): { fields: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { fields: {}, body: text };
  const fields: Record<string, unknown> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (pair) fields[pair[1]!] = /^-?\d+(\.\d+)?$/.test(pair[2]!) ? Number(pair[2]) : pair[2];
  }
  return { fields, body: text.slice(match[0].length) };
}

function jsonFields(text: string | undefined): Record<string, unknown> {
  try {
    const value: unknown = text === undefined ? null : JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function readDocument(state: BundleState, path: string): DocumentInfo {
  const text = state.files.get(path);
  if (text === undefined) throw new Error(`There is no file "${path}" in the suite folder.`);
  const modifiedAt = state.times.get(path) ?? 0;
  if (!/\.(md|markdown|mdx|txt)$/i.test(path)) return { path, fields: {}, body: text, truncated: false, modifiedAt };
  const { fields, body } = splitFrontMatter(text);
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  return { path, fields: { ...fields, ...jsonFields(state.files.get(`${folder}meta.json`)) }, body, truncated: false, modifiedAt };
}

const textOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function readItem(state: BundleState, spec: HarnessBundle, key: string): BundleDetail {
  const base = `${spec.folder}/${key}`;
  const files: DashboardFile[] = [...state.files]
    .filter(([path]) => path.startsWith(`${base}/`))
    .map(([path, text]) => ({ path, size: new TextEncoder().encode(text).length, modifiedAt: state.times.get(path) ?? 0 }));
  if (files.length === 0) throw new Error(`There is no "${key}" in ${spec.title}.`);
  const parts: BundlePart[] = spec.parts.map((part) => {
    const pattern = globRegExp(part.file);
    const matches = files.map((file) => file.path).filter((path) => pattern.test(path.slice(base.length + 1)));
    return { ...part, present: matches.length > 0, matches };
  });
  const required = parts.filter((part) => !part.optional);
  const primaryPath = spec.primary ? `${base}/${spec.primary}` : null;
  const primary = primaryPath && state.files.has(primaryPath) ? readDocument(state, primaryPath) : null;
  const fields = { ...primary?.fields, ...jsonFields(state.files.get(`${base}/meta.json`)) };
  const heading = primary ? (/^#{1,6}[ \t]+(.+)$/m.exec(primary.body)?.[1] ?? null) : null;
  const item: BundleItem = {
    bundle: spec.name,
    key,
    path: base,
    title: textOf(fields['title']) ?? textOf(fields['meta_title']) ?? heading,
    fields,
    parts,
    done: required.filter((part) => part.present).length,
    total: required.length,
    next: required.find((part) => !part.present) ?? null,
    modifiedAt: Math.max(...files.map((file) => file.modifiedAt)),
    row: null,
  };
  return { ...item, primary, files: files.sort((a, b) => (a.path < b.path ? -1 : 1)) };
}

function specOf(state: BundleState, name: string): HarnessBundle {
  const spec = state.bundles.find((bundle) => bundle.name === name);
  if (!spec) throw new Error(`There is no bundle "${name}" in suite.yaml.`);
  return spec;
}

/** The keys of a bundle's items: the folders under its folder. */
export function keysOf(state: BundleState, name: string): string[] {
  const { folder } = specOf(state, name);
  return [...new Set([...state.files.keys()].filter((path) => path.startsWith(`${folder}/`)).map((path) => path.split('/')[1]!))];
}

/** The fake host's documents and bundles calls. */
export function bundleHandlers(state: BundleState) {
  return {
    'documents.get': ({ path }: { path: string }): DocumentInfo => readDocument(state, path),
    'bundles.list': ({ name }: { name: string }): BundleItem[] =>
      keysOf(state, name)
        .map((key) => {
          const { primary: _primary, files: _files, ...item } = readItem(state, specOf(state, name), key);
          return item;
        })
        .sort((a, b) => b.modifiedAt - a.modifiedAt),
    'bundles.get': ({ name, key }: { name: string; key: string }): BundleDetail => readItem(state, specOf(state, name), key),
  };
}

/** Writes the first missing required part of an item, as a run's next stage would. Returns its path, or null. */
export function writeNextPart(state: BundleState, name: string, key: string): string | null {
  const next = bundleHandlers(state)['bundles.get']({ name, key }).next;
  if (!next) return null;
  const path = `${specOf(state, name).folder}/${key}/${next.file.replace('*', 'svg')}`;
  writeFile(state, path, path.endsWith('.md') ? '## Written by the run\n\nA new part.\n' : '{}');
  return path;
}
