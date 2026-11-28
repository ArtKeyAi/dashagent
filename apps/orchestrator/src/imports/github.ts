import { mkdirSync } from 'node:fs';
import { killTree } from '@dashagent/agents';
import { exec, type IGitStringResult } from 'dugite';
import { ensureGitEnvironment, gitEnvironment } from '../pipelines/checkpoints';

/**
 * Public GitHub sources, cloned with the bundled Git and isolated like the checkpoints: no system or global config,
 * no hooks, no credential helper, no prompts, one commit deep, no submodules, no LFS, no symlinks.
 */

export interface GithubTarget {
  owner: string;
  repo: string;
  /** A branch, tag or commit; null for the default branch. */
  ref: string | null;
  /** A folder (`/tree/`) or file (`/blob/`) inside the repo. */
  path: string | null;
  blob: boolean;
}

export const PUBLIC_ONLY = 'Public GitHub repos only: clone it yourself and import the folder.';

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
/** Never a ref git could read as an option, or one that climbs out. */
const REF = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/;

/** `github.com/<o>/<r>`, `/tree/<ref>[/<path>]`, `/blob/<ref>/<path>`. The ref is the first segment after tree or blob. */
export function parseGithubUrl(raw: string): GithubTarget {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`${raw} isn't a URL.`);
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com' || url.username || url.password || url.port) {
    throw new Error('Only https://github.com/<owner>/<repo> URLs can be imported.');
  }
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const [owner, rawRepo, kind, ref, ...rest] = parts;
  const repo = rawRepo?.replace(/\.git$/, '');
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo) || owner.startsWith('.') || repo.startsWith('.')) {
    throw new Error('Only https://github.com/<owner>/<repo> URLs can be imported.');
  }
  if (kind === undefined) return { owner, repo, ref: null, path: null, blob: false };
  if ((kind !== 'tree' && kind !== 'blob') || !ref) throw new Error('Use a repo URL, or one with /tree/<ref>/… or /blob/<ref>/….');
  if (!REF.test(ref) || ref.includes('..')) throw new Error(`"${ref}" isn't a branch, tag or commit.`);
  if (rest.some((part) => part === '..' || part === '.' || part.includes('\\'))) throw new Error('The path in the URL leaves the repo.');
  if (kind === 'blob' && rest.length === 0) throw new Error('A /blob/ URL needs a file path.');
  return { owner, repo, ref, path: rest.length > 0 ? rest.join('/') : null, blob: kind === 'blob' };
}

export interface CloneOptions {
  dataDir: string;
  target: GithubTarget;
  /** An empty folder for the clone. */
  dest: string;
  /** `https://github.com` in the app; tests point it at local repos. */
  base?: string;
  signal?: AbortSignal;
}

type Git = (args: string[], stdin?: string) => Promise<IGitStringResult>;

/** Runs git in `dest`, isolated: the bundled Git, no user config, only the one protocol, and killed on abort. */
function gitIn(dataDir: string, dest: string, local: boolean, signal?: AbortSignal): Git {
  ensureGitEnvironment(dataDir);
  const config = [
    'core.symlinks=false',
    'credential.helper=',
    'core.fsmonitor=false',
    'submodule.recurse=false',
    'fetch.recurseSubmodules=false',
    'advice.detachedHead=false',
    // No background gc or maintenance: it would outlive the clone and keep its folder busy.
    'maintenance.auto=false',
    'gc.auto=0',
    'protocol.allow=never',
    `protocol.${local ? 'file' : 'https'}.allow=always`,
  ].flatMap((setting) => ['-c', setting]);
  const env = { ...gitEnvironment(dataDir), GIT_LFS_SKIP_SMUDGE: '1', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' };
  return async (args, stdin) => {
    let pid: number | undefined;
    const onAbort = () => void (pid !== undefined ? killTree(pid) : undefined);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (signal?.aborted) throw new Error('The import was stopped.');
      return await exec([...config, ...args], dest, { env, ...(stdin !== undefined ? { stdin } : {}), processCallback: (child) => (pid = child.pid) });
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  };
}

/** Fetches one commit of the repo into `dest` and checks it out. Returns the commit id. */
export async function cloneGithub({ dataDir, target, dest, base = 'https://github.com', signal }: CloneOptions): Promise<string> {
  mkdirSync(dest, { recursive: true });
  const local = base.startsWith('file:');
  const url = `${base}/${target.owner}/${target.repo}.git`;
  const git = gitIn(dataDir, dest, local, signal);

  const init = await git(['init', '--quiet']);
  if (init.exitCode !== 0) throw new Error(`git init failed: ${init.stderr.trim()}`);
  // A URL that names a folder or file inside the repo fetches only that part: the tree without blobs, then a sparse
  // checkout that downloads the blobs it needs. A big repo (docs, images) then costs a second, not minutes.
  const partial = !local && target.path !== null;
  if (partial) {
    const remote = await git(['remote', 'add', 'origin', url]);
    if (remote.exitCode !== 0) throw new Error(`git remote failed: ${remote.stderr.trim()}`);
  }
  const fetched = await git(
    partial
      ? ['fetch', '--quiet', '--depth', '1', '--no-tags', '--filter=blob:none', 'origin', target.ref ?? 'HEAD']
      : ['fetch', '--quiet', '--depth', '1', '--no-tags', '--', url, target.ref ?? 'HEAD'],
  );
  if (signal?.aborted) throw new Error('The import was stopped.');
  if (fetched.exitCode !== 0) throw new Error(fetchError(fetched.stderr, target));
  if (partial) {
    const pattern = `/${target.path}${target.blob ? '' : '/'}`;
    const sparse = await git(['sparse-checkout', 'set', '--no-cone', pattern]);
    if (sparse.exitCode !== 0) throw new Error(`git sparse-checkout failed: ${sparse.stderr.trim()}`);
  }
  const checkout = await git(['checkout', '--quiet', '--detach', 'FETCH_HEAD']);
  if (checkout.exitCode !== 0) throw new Error(`Couldn't check out the repo: ${checkout.stderr.trim().split('\n')[0]}`);
  const head = await git(['rev-parse', 'HEAD']);
  if (head.exitCode !== 0) throw new Error(`git rev-parse failed: ${head.stderr.trim()}`);
  return head.stdout.trim();
}

function fetchError(stderr: string, target: GithubTarget): string {
  const text = stderr.toLowerCase();
  // GitHub answers a private repo with "Repository not found", the same as a missing one.
  if (/repository not found|could not read username|authentication failed|terminal prompts disabled|access denied|(returned error|http):? 40[134]\b/.test(text)) {
    return PUBLIC_ONLY;
  }
  if (/couldn't find remote ref|not our ref|no such remote ref|unadvertised object/.test(text)) {
    return `There is no branch, tag or commit "${target.ref}" in ${target.owner}/${target.repo}.`;
  }
  return `Couldn't fetch ${target.owner}/${target.repo}: ${stderr.trim().split('\n').at(-1) ?? 'git failed'}`;
}

/**
 * A partial clone (a URL with a path) has only its path checked out. These list every path in the commit (trees are
 * fetched, blobs aren't) and check out more of them (`git sparse-checkout add`), which downloads just their blobs.
 */
export async function repoPaths(dataDir: string, dest: string, signal?: AbortSignal): Promise<string[]> {
  const listed = await gitIn(dataDir, dest, false, signal)(['ls-tree', '-r', '-z', '--name-only', 'HEAD']);
  if (listed.exitCode !== 0) throw new Error(`git ls-tree failed: ${listed.stderr.trim()}`);
  return listed.stdout.split('\0').filter(Boolean);
}

export async function checkoutMore(dataDir: string, dest: string, patterns: string[], signal?: AbortSignal): Promise<void> {
  if (patterns.length === 0) return;
  const added = await gitIn(dataDir, dest, false, signal)(['sparse-checkout', 'add', '--stdin'], `${patterns.join('\n')}\n`);
  if (added.exitCode !== 0) throw new Error(`git sparse-checkout failed: ${added.stderr.trim()}`);
}
