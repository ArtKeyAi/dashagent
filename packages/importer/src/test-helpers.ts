import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { zipSync } from 'fflate';
import { copySource, type CopyReport } from './copy';
import { detectSource, type Detection } from './detect';
import { finishImport, type FinishResult } from './finish';
import { readMarketplace, resolveChoice, type Marketplace } from './marketplace';
import { readSource } from './read';
import type { SourceSummary } from './summary';

/** Test-only helpers: run a fixture case through the importer, in a temp folder. */

export const FIXTURES = join(import.meta.dirname, '..', 'fixtures');

const temps: string[] = [];

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-importer-'));
  temps.push(dir);
  return dir;
}

export async function cleanTemps(): Promise<void> {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
}

/** A folder as a zip: its contents at the root, or inside one top-level folder. */
export async function zipFolder(folder: string, layout: 'root' | 'folder', name: string): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  async function walk(relative: string) {
    for (const entry of await readdir(join(folder, relative))) {
      const path = relative ? `${relative}/${entry}` : entry;
      if ((await stat(join(folder, path))).isDirectory()) await walk(path);
      else files[layout === 'folder' ? `${name}/${path}` : path] = new Uint8Array(await readFile(join(folder, path)));
    }
  }
  await walk('');
  return zipSync(files);
}

export interface Imported {
  dir: string;
  copy: CopyReport;
  detection: Detection;
  market: Marketplace | null;
  /** The folder the summary was read from. */
  root: string;
  summary: SourceSummary;
  result: FinishResult;
}

export interface FixtureCase {
  source: string;
  feed: 'folder' | 'file' | 'zip' | 'paste';
  choose?: string | null;
  [key: string]: unknown;
}

/** Copies, detects, reads (choosing a marketplace plugin), and finishes with the baseline draft. */
export async function importCase(fixture: string, testCase: FixtureCase, zipLayout: 'root' | 'folder' = 'folder'): Promise<Imported> {
  const dir = await tempDir();
  const sourcePath = join(FIXTURES, fixture, ...testCase.source.split('/'));
  const copyDir = join(dir, 'src');
  let copy: CopyReport;
  if (testCase.feed === 'zip') {
    const zipPath = join(dir, `${posix.basename(testCase.source)}.zip`);
    await writeFile(zipPath, await zipFolder(sourcePath, zipLayout, posix.basename(testCase.source)));
    copy = await copySource({ type: 'file', path: zipPath }, copyDir);
  } else if (testCase.feed === 'paste') {
    copy = await copySource({ type: 'text', text: await readFile(sourcePath, 'utf8') }, copyDir);
  } else {
    copy = await copySource({ type: testCase.feed, path: sourcePath }, copyDir);
  }
  const detected = await detectSource(copyDir, copy.entry);
  if (!detected.ok) throw new Error(`${fixture}: ${detected.message}`);
  let detection = detected.detection;
  let root = copyDir;
  let market: Marketplace | null = null;
  let marketOption: { kind: 'claudeMarketplace' | 'codexMarketplace'; entry: Record<string, unknown> } | undefined;
  if (detection.kind === 'claudeMarketplace' || detection.kind === 'codexMarketplace') {
    market = await readMarketplace(copyDir);
    const choice = resolveChoice(market, testCase.choose ?? '');
    if (choice.type !== 'local') throw new Error(`${fixture}: ${testCase.choose} isn't a local plugin`);
    root = join(copyDir, ...choice.folder.split('/'));
    marketOption = { kind: detection.kind, entry: choice.entry };
    const inner = await detectSource(root);
    if (!inner.ok) throw new Error(`${fixture}: ${inner.message}`);
    detection = inner.detection;
  }
  const summary = await readSource(root, detection, { name: posix.basename(testCase.source).replace(/\.\w+$/, ''), copy, market: marketOption });
  const result = await finishImport({ summary, draft: summary.baseline, copy, source: root, stage: join(dir, 'stage') });
  return { dir, copy, detection, market, root, summary, result };
}
