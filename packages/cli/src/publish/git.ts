import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { Problem } from '../problems';
import { problem } from '../validate/problem';
import type { Runner } from './runner';

/**
 * What publish needs from git, and what isn't ready yet: the suite in a GitHub repo, its version tagged, the tag
 * pushed, and the suite's folder at the tag exactly what's checked out (what validate checked is what's submitted).
 */

export interface RepoFacts {
  owner: string;
  name: string;
  /** The suite's folder in the repo, with forward slashes; '' at the top. */
  path: string;
  tag: string;
  commit: string;
}

const SCREENSHOT_BYTES = 2 * 1024 * 1024;
const MAX_SCREENSHOTS = 8;

const notReady = (file: string, message: string, fix: string) => problem('error', 'package', file, null, message, fix);
const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? '';

/** `owner/name` of a GitHub remote, from its https or ssh address. */
export function githubRepo(url: string): { owner: string; name: string } | null {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com(?::\d+)?\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return match ? { owner: match[1]!, name: match[2]! } : null;
}

export async function repoFacts(
  run: Runner,
  { suite, version, screenshots, cwd }: { suite: string; version: string; screenshots: string[]; cwd: string },
): Promise<{ facts: RepoFacts | null; screenshots: string[]; problems: Problem[] }> {
  const problems: Problem[] = [];
  const done = (facts: RepoFacts | null, shots: string[] = []) => ({ facts, screenshots: shots, problems });
  const git = (args: string[], at = suite) => run('git', args, { cwd: at });

  const top = await git(['rev-parse', '--show-toplevel']);
  if (top.missing) {
    problems.push(notReady('.', "git isn't installed.", 'Install git, keep the suite in a GitHub repo, then run publish again.'));
    return done(null);
  }
  if (top.code !== 0) {
    problems.push(notReady('.', "The suite isn't in a git repo.", 'Keep the project in a GitHub repo: git init, commit, push it to GitHub, then tag the version (git tag v<version>) and push the tag.'));
    return done(null);
  }
  const root = resolve(top.stdout.trim());
  const origin = await git(['remote', 'get-url', 'origin']);
  const repo = origin.code === 0 ? githubRepo(origin.stdout) : null;
  if (!repo) {
    problems.push(
      notReady(
        '.',
        origin.code === 0 ? `The repo's origin isn't on GitHub (${firstLine(origin.stdout)}).` : 'The repo has no origin remote.',
        'Push the repo to GitHub and make it the origin: git remote add origin https://github.com/<you>/<repo>.git, then git push -u origin HEAD.',
      ),
    );
  }
  // Git's own answer, so a path through a link, a junction or a short name can't make the suite look outside the repo.
  const prefix = await git(['rev-parse', '--show-prefix']);
  const path = prefix.stdout.trim().replace(/\/+$/, '');
  // The suite's folder, without the developer kit's (validate writes it there in a single-level project).
  const pathspec = [path || '.', `:(exclude)${path ? `${path}/` : ''}.dashagent-dev`];
  const tag = `v${version}`;

  const tagged = await git(['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`], root);
  const commit = tagged.code === 0 ? tagged.stdout.trim() : null;
  if (!commit) {
    problems.push(notReady('suite.yaml', `The version ${version} isn't tagged: there's no tag ${tag}.`, `Commit the suite, then tag it: git tag ${tag} && git push origin ${tag}.`));
  } else {
    const status = await git(['status', '--porcelain', '--', ...pathspec], root);
    const changed = await git(['diff', '--name-only', commit, '--', ...pathspec], root);
    if (status.stdout.trim() || changed.stdout.trim()) {
      problems.push(
        notReady(
          '.',
          `The suite as checked out isn't what ${tag} holds${status.stdout.trim() ? ': it has uncommitted changes' : ''}, so validate checked something else than the submission.`,
          `Commit the changes and tag a new version (raise version: in suite.yaml), or check out ${tag} and run publish there.`,
        ),
      );
    }
    if (repo) {
      const remote = await git(['ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`], root);
      if (remote.code !== 0) {
        problems.push(notReady('.', `Couldn't read the tags on GitHub: ${firstLine(remote.stderr) || `git exited with ${remote.code}`}.`, 'Check the network and your access to the repo, then run publish again.'));
      } else {
        // An annotated tag lists its own object, then the commit it points at (`^{}`).
        const lines = remote.stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => line.split(/\s+/));
        const pushed = (lines.find(([, ref]) => ref?.endsWith('^{}')) ?? lines[0])?.[0];
        if (!pushed) problems.push(notReady('.', `The tag ${tag} isn't on GitHub yet.`, `Push it: git push origin ${tag}.`));
        else if (pushed !== commit) problems.push(notReady('.', `The tag ${tag} on GitHub points at another commit than yours.`, `Tag a new version, or make the tags agree (git fetch --tags), then run publish again.`));
      }
    }
  }

  const shots: string[] = [];
  if (screenshots.length > MAX_SCREENSHOTS) problems.push(notReady('.', `${screenshots.length} screenshots; a listing has up to ${MAX_SCREENSHOTS}.`, 'Pick the best eight.'));
  const realRoot = real(root);
  for (const given of screenshots.slice(0, MAX_SCREENSHOTS)) {
    const full = resolve(cwd, given);
    if (!existsSync(full) || !statSync(full).isFile()) {
      problems.push(notReady(given, `There's no screenshot at ${given}.`, 'Save it there (dashagent screenshot --out <path>), commit it and tag the version.'));
      continue;
    }
    const at = relative(realRoot, real(full));
    const repoPath = at.split(/[\\/]/).join('/');
    if (!at || at.startsWith('..') || isAbsolute(at)) {
      problems.push(notReady(given, `The screenshot ${given} isn't in the repo.`, 'Commit the image to the repo (a screenshots/ folder beside suite/ works), then tag the version.'));
      continue;
    }
    if (statSync(full).size > SCREENSHOT_BYTES) problems.push(notReady(repoPath, `The screenshot ${repoPath} is over 2 MB.`, 'Save it smaller: a 1280 px wide PNG or WebP is plenty.'));
    else if (!imageType(readFileSync(full).subarray(0, 12))) problems.push(notReady(repoPath, `${repoPath} isn't a PNG, JPEG or WebP image.`, 'Save the screenshot as a PNG, JPEG or WebP.'));
    else if (commit && (await git(['cat-file', '-e', `${commit}:${repoPath}`], root)).code !== 0) {
      problems.push(notReady(repoPath, `The screenshot ${repoPath} isn't in ${tag}.`, 'Commit it and tag a new version: the maintainer reads the repo at the tag.'));
    }
    shots.push(repoPath);
  }
  return done(repo && commit ? { owner: repo.owner, name: repo.name, path, tag, commit } : null, shots);
}

/** The real path (links, junctions and short names resolved), as git reports its own. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** The image type the bytes start with: PNG, JPEG or WebP, as the app's Publish accepts. */
export function imageType(data: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const starts = (bytes: number[], at = 0) => bytes.every((byte, index) => data[at + index] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}
