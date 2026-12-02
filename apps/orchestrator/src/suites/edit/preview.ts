import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSources, esbuildCompiler, readSources, type Compiler } from '@halfdesk/host';
import { isDashboardReview, type PendingReview } from '@halfdesk/types';
import { layDashboard } from '../../suggestions/draft';
import { previewDir, reviewFiles } from './reviews';

/**
 * A waiting chat change's preview: the suite's `dashboard/` as it is now, with the change's files laid over it, built
 * into the review's own folder (`preview/`), so the frame can run the proposed version before Keep. The build is kept
 * while the dashboard and the change stay the same; `decideReview` removes it with Keep or Discard.
 */

const BUILD_FILE = 'bundle.js';
const ID_FILE = 'build-id.txt';

/** One preview build at a time per review: the shell page and its script can ask at once. */
const building = new Map<string, Promise<{ buildId: string; script: string }>>();

export function previewBundle(
  dataDir: string,
  review: PendingReview,
  folder: string,
  compiler: Compiler = esbuildCompiler,
): Promise<{ buildId: string; script: string }> {
  if (review.state !== 'pending') return Promise.reject(new Error(`This change was ${review.state} already, so there's nothing to preview.`));
  if (!isDashboardReview(review)) return Promise.reject(new Error("This change doesn't touch the dashboard, so there's nothing to preview."));
  const running = building.get(review.id);
  if (running) return running;
  const done = build(dataDir, review, folder, compiler).finally(() => building.delete(review.id));
  building.set(review.id, done);
  return done;
}

async function build(dataDir: string, review: PendingReview, folder: string, compiler: Compiler): Promise<{ buildId: string; script: string }> {
  const dir = previewDir(dataDir, review);
  const stage = join(dir, 'suite');
  try {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
    layDashboard(folder, stage, reviewFiles(dataDir, review));
    const sources = readSources(stage, compiler.id);
    if (!sources) throw new Error('With this change the suite has no dashboard to preview.');
    // The same dashboard and change as last time: the build is still good.
    const saved = existsSync(join(dir, ID_FILE)) ? readFileSync(join(dir, ID_FILE), 'utf8') : null;
    if (saved === sources.hash && existsSync(join(dir, BUILD_FILE))) return { buildId: saved, script: readFileSync(join(dir, BUILD_FILE), 'utf8') };
    const built = await buildSources(stage, sources, compiler, null);
    if (!built.ok || built.script === null) {
      const lines = built.problems.slice(0, 5).map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`);
      throw new Error(`The proposed dashboard doesn't build: ${lines.join(' ') || 'the build gave no reason.'}`);
    }
    mkdirSync(dir, { recursive: true });
    const temp = join(dir, `${BUILD_FILE}.${process.pid}.tmp`);
    writeFileSync(temp, built.script, 'utf8');
    renameSync(temp, join(dir, BUILD_FILE));
    writeFileSync(join(dir, ID_FILE), sources.hash, 'utf8');
    return { buildId: sources.hash, script: built.script };
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
