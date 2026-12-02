import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { DEV_DIR } from './names';
import { CliError, EXIT } from './output';

/**
 * Where things are. A project made by `halfdesk new` has two levels: the developer's files at the top and the suite in
 * `suite/`. A folder that is itself a suite (a single level) works too; then the project is the suite folder.
 */

export interface Project {
  /** The developer's folder: `AGENTS.md` for the coding agent, `package.json`, `.halfdesk-dev/`. */
  root: string;
  /** The AI Suite: `suite.yaml`, its SOP, `dashboard/`… What's validated, packed and imported. */
  suite: string;
  /** `<root>/.halfdesk-dev`: the dev logs, the scratch copy, the type check's config. */
  dev: string;
}

const SUITE_DIR = 'suite';
const isSuite = (folder: string) => existsSync(join(folder, 'suite.yaml')) || existsSync(join(folder, 'AGENTS.md')) || existsSync(join(folder, 'agents'));
const isDir = (path: string) => existsSync(path) && statSync(path).isDirectory();

function projectOf(suite: string): Project {
  const parent = dirname(suite);
  const twoLevels = basename(suite) === SUITE_DIR && (existsSync(join(parent, 'package.json')) || existsSync(join(parent, DEV_DIR)) || existsSync(join(parent, 'CLAUDE.md')));
  const root = twoLevels ? parent : suite;
  return { root, suite, dev: join(root, DEV_DIR) };
}

/**
 * The suite a command works on: the folder given, else the nearest one from `cwd` up. A folder with `suite/suite.yaml`
 * means its `suite/`; a folder with `suite.yaml` (or an SOP or agents) is the suite.
 */
export function findProject(cwd: string, given?: string): Project {
  if (given) {
    const folder = resolve(cwd, given);
    if (!isDir(folder)) throw new CliError(EXIT.environment, `There's no folder ${folder}.`, 'Give the suite folder, or run the command inside the project.');
    if (existsSync(join(folder, SUITE_DIR, 'suite.yaml'))) return projectOf(join(folder, SUITE_DIR));
    if (isSuite(folder)) return projectOf(folder);
    throw new CliError(EXIT.environment, `${folder} isn't an AI Suite: it has no suite.yaml, AGENTS.md or agents folder.`, 'Run "halfdesk new <folder>" to start one, or give the folder that holds suite.yaml.');
  }
  for (let folder = resolve(cwd); ; folder = dirname(folder)) {
    if (existsSync(join(folder, SUITE_DIR, 'suite.yaml'))) return projectOf(join(folder, SUITE_DIR));
    if (existsSync(join(folder, 'suite.yaml'))) return projectOf(folder);
    if (dirname(folder) === folder) break;
  }
  throw new CliError(EXIT.environment, `No AI Suite here: no suite.yaml in ${resolve(cwd)} or above it, or in a suite/ folder.`, 'Run "halfdesk new <folder>" to start one, or give the suite folder as an argument.');
}

/** Files the kit writes in a project, all under `.halfdesk-dev/` (git-ignored by the template). */
export const devPaths = (project: Project) => ({
  /** `halfdesk dev`'s log. */
  devLog: join(project.dev, 'dev-log.jsonl'),
  /** The app's developer-mode log. */
  appLog: join(project.dev, 'app-log.jsonl'),
  /** `dev`'s scratch copy of the suite: clicks and actions change this, never the suite folder. */
  work: join(project.dev, 'work'),
  /** The type check's generated tsconfig. */
  check: join(project.dev, 'check'),
  /** Real key values for `dev`, written by the developer (KEY=value lines). Placeholders otherwise. */
  keys: keysFile(project),
  /** The running `dev` server's address, for `screenshot` and `run` to find it. */
  server: join(project.dev, 'server.json'),
});

/** `keys.env`, or the one a project made before the rename to Halfdesk still has in `.dashagent-dev/`. */
function keysFile(project: Project): string {
  const file = join(project.dev, 'keys.env');
  const legacy = join(project.root, '.dashagent-dev', 'keys.env');
  return !existsSync(file) && existsSync(legacy) ? legacy : file;
}
