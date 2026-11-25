import { existsSync } from 'node:fs';
import { chmod, lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { isRecord, looksLikeText, parseJson, sha256, toPosix, treeHash, unsafePath } from './files';
import { scrubSecrets } from './secrets';
import { planFile } from './single-file';

/**
 * The safe copy (M4 "The safe copy filters on the way in"): a folder, a file, a `.zip`/`.plugin` or pasted text
 * goes into an empty folder through one filter. Secret files, keys, symlinks, oversized files and paths that escape
 * are skipped and listed; literal secrets in text files become `${NAME}` references. Nothing is ever run or followed.
 */

export const COPY_LIMITS = { maxFiles: 5000, maxBytes: 200 * 1024 * 1024, maxFileBytes: 5 * 1024 * 1024 };
export type CopyLimits = typeof COPY_LIMITS;

export interface CopyReport {
  files: number;
  bytes: number;
  /** Left out, with the reason. Folders end with `/`. */
  skipped: Array<{ path: string; reason: string }>;
  /** Literal secrets replaced by `${name}`. */
  secretsRemoved: Array<{ path: string; name: string; where: string; pattern: string }>;
  /** Variable names read from `.env.example` and its siblings (copied with their values blanked). */
  keyNamesFromExamples: Array<{ name: string; file: string }>;
  /** A hash of the copied tree: the same source gives the same hash. */
  hash: string;
  /** For a single-file source: that file inside the copy. */
  entry: string | null;
}

export type CopyInput =
  | { type: 'folder'; path: string }
  /** A single file. `.zip` and `.plugin` are unpacked; a SKILL.md, recipe or workflow brings what it references. */
  | { type: 'file'; path: string }
  /** Pasted MCP config (`.mcp.json` or a registry `server.json`). */
  | { type: 'text'; text: string };

/** The copy stops: too many files or bytes, or a source that can't be read. */
export class CopyError extends Error {}

const ENV_EXAMPLES = new Set(['.env.example', '.env.sample', '.env.template']);
const SKIP_DIRS: Record<string, string> = {
  '.git': 'git folder',
  node_modules: 'dependencies folder',
  '.ssh': 'SSH folder',
  '.aws': 'AWS credentials folder',
  '.gnupg': 'GnuPG folder',
};
const CREDENTIAL_FILES = new Set(['.npmrc', '.netrc', '_netrc', '.pypirc', '.git-credentials', 'auth.json', '.credentials.json']);

/** Why a file or folder is left out by name, or null. Matched the way Windows stores names (any case, no trailing dot). */
export function skipReason(path: string, isDir: boolean): string | null {
  const unsafe = unsafePath(path);
  if (unsafe) return unsafe === 'escapes the folder' || unsafe === 'absolute path' ? `${unsafe} (path traversal)` : unsafe;
  const parts = toPosix(path).split('/').map((part) => part.replace(/[. ]+$/, '').toLowerCase());
  for (const [index, part] of parts.entries()) {
    const dir = isDir || index < parts.length - 1;
    if (dir && SKIP_DIRS[part]) return SKIP_DIRS[part]!;
  }
  if (isDir) return null;
  const name = parts[parts.length - 1] ?? '';
  if (ENV_EXAMPLES.has(name)) return null;
  if (name === '.env' || name.startsWith('.env.') || name.endsWith('.env')) return 'env file';
  if (/\.(pem|key|p12|pfx|keystore|jks|ppk)$/.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(name)) return 'private key';
  if (CREDENTIAL_FILES.has(name) || /^credentials.*\.json$/.test(name) || /^service-account.*\.json$/.test(name)) return 'credential file';
  if (name.endsWith('.kdbx')) return 'password database';
  if (parts.slice(-2).join('/') === '.claude/settings.local.json') return 'personal settings (may hold secrets)';
  return null;
}

export async function copySource(input: CopyInput, dest: string, limits: CopyLimits = COPY_LIMITS): Promise<CopyReport> {
  const writer = await newWriter(dest, limits);
  if (input.type === 'text') {
    const name = isRegistryEntry(parseJson(input.text)) ? 'server.json' : '.mcp.json';
    await writer.add(name, new TextEncoder().encode(input.text), 0);
    return writer.report(name);
  }
  const info = await lstat(input.path).catch(() => null);
  if (!info) throw new CopyError(`Can't read ${input.path}.`);
  if (info.isSymbolicLink()) throw new CopyError('The source is a symlink or junction. Import the folder it points to.');
  if (input.type === 'folder') {
    if (!info.isDirectory()) throw new CopyError(`${input.path} is not a folder.`);
    await copyFolder(input.path, '', writer);
    return writer.report(null);
  }
  if (!info.isFile()) throw new CopyError(`${input.path} is not a file.`);
  if (/\.(zip|plugin)$/i.test(input.path)) {
    if (info.size > limits.maxBytes) throw new CopyError('The archive is over 200 MB.');
    await unpackZip(new Uint8Array(await readFile(input.path)), writer, limits);
    return writer.report(null);
  }
  const plan = await planFile(input.path);
  if (plan.files === 'all') await copyFolder(plan.root, '', writer);
  else for (const path of plan.files) await copyOne(plan.root, path, writer);
  return writer.report(plan.entry);
}

// ---- the writer: one filter for every way in --------------------------------------------------------

interface Writer {
  add(path: string, data: Uint8Array, mode: number): Promise<void>;
  skip(path: string, reason: string): void;
  report(entry: string | null): CopyReport;
}

async function newWriter(dest: string, limits: CopyLimits): Promise<Writer> {
  if (existsSync(dest) && (await readdir(dest)).length > 0) throw new CopyError(`${dest} is not empty.`);
  await mkdir(dest, { recursive: true });
  const hashes: Record<string, string> = {};
  const state: Omit<CopyReport, 'hash' | 'entry'> = { files: 0, bytes: 0, skipped: [], secretsRemoved: [], keyNamesFromExamples: [] };

  const skip = (path: string, reason: string) => {
    state.skipped.push({ path, reason });
  };
  return {
    skip,
    async add(rawPath, data, mode) {
      const path = toPosix(rawPath);
      const reason = skipReason(rawPath, false);
      if (reason) return skip(rawPath, reason);
      if (data.length > limits.maxFileBytes) return skip(path, 'over 5 MB');
      if (state.files + 1 > limits.maxFiles) throw new CopyError('The source has more than 5,000 files. Import a smaller folder.');
      if (state.bytes + data.length > limits.maxBytes) throw new CopyError('The source is over 200 MB. Import a smaller folder.');

      let out = data;
      if (looksLikeText(data)) {
        const original = new TextDecoder().decode(data);
        let text = original;
        if (ENV_EXAMPLES.has(basename(path).toLowerCase())) {
          text = text.replace(/^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)[ \t]*=.*$/gm, (_, lead: string, name: string) => {
            state.keyNamesFromExamples.push({ name, file: path });
            return `${lead}${name}=`;
          });
        }
        const scrubbed = scrubSecrets(text, path);
        for (const hit of scrubbed.hits) state.secretsRemoved.push({ path, ...hit });
        if (scrubbed.text !== original) out = new TextEncoder().encode(scrubbed.text);
      }
      const target = join(dest, ...path.split('/'));
      await mkdir(dirname(target), { recursive: true });
      try {
        await writeFile(target, out, { flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return skip(path, 'name clash (differs only in case)');
        throw error;
      }
      if (mode & 0o111) await chmod(target, 0o755).catch(() => undefined);
      hashes[path] = sha256(out);
      state.files++;
      state.bytes += out.length;
    },
    report(entry) {
      return { ...state, hash: treeHash(hashes), entry };
    },
  };
}

async function copyFolder(root: string, relative: string, writer: Writer): Promise<void> {
  const names = (await readdir(join(root, relative))).sort();
  for (const name of names) {
    const path = relative ? `${relative}/${name}` : name;
    const info = await lstat(join(root, path));
    if (info.isSymbolicLink()) {
      writer.skip(path, 'symlink or junction');
    } else if (info.isDirectory()) {
      const reason = skipReason(path, true);
      if (reason) writer.skip(`${path}/`, reason);
      else await copyFolder(root, path, writer);
    } else if (info.isFile()) {
      await copyOne(root, path, writer);
    } else {
      writer.skip(path, 'not a regular file');
    }
  }
}

/** Copies one file found by a walk or a plan, checking it again with lstat. */
async function copyOne(root: string, path: string, writer: Writer): Promise<void> {
  const reason = skipReason(path, false);
  if (reason) return writer.skip(path, reason);
  const full = join(root, ...path.split('/'));
  const info = await lstat(full);
  if (info.isSymbolicLink()) return writer.skip(path, 'symlink or junction');
  if (!info.isFile()) return writer.skip(path, 'not a regular file');
  if (info.size > COPY_LIMITS.maxFileBytes) return writer.skip(path, 'over 5 MB');
  await writer.add(path, new Uint8Array(await readFile(full)), info.mode);
}

/**
 * Unpacks a zip through the writer. Entries that escape (zip slip), absolute paths and drive letters are skipped.
 * When the archive holds one top-level folder and nothing else, its contents become the root (Cowork's rule).
 * Declared sizes are checked before anything inflates; fflate inflates into a buffer of the declared size.
 */
async function unpackZip(data: Uint8Array, writer: Writer, limits: CopyLimits): Promise<void> {
  const entries: Array<{ name: string; size: number }> = [];
  try {
    unzipSync(data, {
      filter(file) {
        entries.push({ name: file.name, size: file.originalSize });
        if (entries.length > limits.maxFiles * 2) throw new CopyError('The archive has more than 5,000 files.');
        return false;
      },
    });
  } catch (error) {
    if (error instanceof CopyError) throw error;
    throw new CopyError(`Can't read the archive: ${(error as Error).message}`);
  }

  // Windows PowerShell's Compress-Archive writes `\` separators, folders included (`kit\skills\`).
  const files = entries.filter((entry) => {
    const name = entry.name.replaceAll('\\', '/');
    return !name.endsWith('/') && !/(^|\/)__MACOSX\/|(^|\/)\.DS_Store$/.test(name);
  });
  const tops = new Set(files.map((entry) => entry.name.replaceAll('\\', '/').split('/')[0]));
  const single = files.every((entry) => entry.name.replaceAll('\\', '/').includes('/')) && tops.size === 1;
  const prefix = single ? `${[...tops][0]}/` : '';

  const wanted = new Map<string, string>();
  let declared = 0;
  for (const entry of files) {
    const raw = entry.name.replaceAll('\\', '/');
    const path = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
    const reason = skipReason(path, false);
    if (reason) writer.skip(raw, reason.includes('traversal') ? `${reason.replace(' (path traversal)', '')} (zip slip)` : reason);
    else if (entry.size > limits.maxFileBytes) writer.skip(path, 'over 5 MB');
    else {
      declared += entry.size;
      wanted.set(entry.name, path);
    }
  }
  if (wanted.size > limits.maxFiles) throw new CopyError('The archive has more than 5,000 files.');
  if (declared > limits.maxBytes) throw new CopyError('The archive unpacks to over 200 MB.');

  const unpacked = unzipSync(data, { filter: (file) => wanted.has(file.name) });
  for (const [name, path] of [...wanted.entries()].sort((a, b) => a[1].localeCompare(b[1]))) {
    const bytes = unpacked[name];
    if (bytes) await writer.add(path, bytes, 0);
  }
}

function isRegistryEntry(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.$schema === 'string' && value.$schema.includes('modelcontextprotocol.io/schemas')) return true;
  return typeof value.name === 'string' && value.name.includes('/') && (Array.isArray(value.packages) || Array.isArray(value.remotes));
}
