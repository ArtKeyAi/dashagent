import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { setTopLevelBlock } from '@dashagent/suite';
import { assets } from '../assets';
import type { Command } from '../command';
import { CLI_NAME } from '../names';
import { CliError, EXIT } from '../output';
import { writeSkill } from '../skill';
import { slugFrom } from '../slug';
import { runNpm } from '../spawn';
import { VERSION } from '../version';

export const newCommand: Command = {
  name: 'new',
  summary: 'Start a suite project: the developer files at the top, the AI Suite in suite/.',
  usage: 'dashagent new <folder> [--name <name>] [--example <name>] [--no-install] [--no-skill]',
  details:
    'Writes AGENTS.md and CLAUDE.md for the coding agent, the "dashagent-suite" skill in .claude/skills and .agents/skills, package.json, tsconfig.json, .vscode settings for suite.yaml completion, and a starting suite in suite/ (one collection, one quick action, one gated action, one workflow, a dashboard). Then runs npm install, unless --no-install. Refuses a folder that already has files.',
  flags: {
    name: { type: 'string', value: '<name>', description: "The suite's name, as people read it. Default: from the folder's name." },
    example: { type: 'string', value: '<name>', description: 'Start from a worked example instead: seo, sales, blog or sample.' },
    'no-install': { type: 'boolean', description: "Don't run npm install." },
    'no-skill': { type: 'boolean', description: "Don't write the skill into .claude/skills and .agents/skills." },
    cli: { type: 'string', value: '<spec>', description: "The devDependency spec for this CLI, such as file:../dashagent-0.1.0.tgz. Default: this CLI's version." },
  },
  output: {
    folder: 'The project folder, absolute.',
    suite: 'The suite folder inside it.',
    files: 'Every file written, relative to the project.',
    installed: 'Whether npm install ran and succeeded.',
    instructions: "The project's AGENTS.md, absolute: a coding agent reads it before anything else (the loop, the rules, the safety model, done).",
    next: 'The commands to run next.',
  },
  exits: {
    [EXIT.ok]: 'Written.',
    [EXIT.usage]: 'No folder given, or an unknown example.',
    [EXIT.environment]: 'The folder has files, or npm install failed.',
  },
  async run({ positionals, flags, cwd }) {
    const target = positionals[0];
    if (!target) throw new CliError(EXIT.usage, 'Give the folder for the new project.', `Run "${CLI_NAME} new <folder>", such as "${CLI_NAME} new my-suite".`);
    const folder = resolve(cwd, target);
    const example = typeof flags['example'] === 'string' ? flags['example'] : null;
    if (example !== null && !examples().includes(example)) {
      throw new CliError(EXIT.usage, `There's no example "${example}".`, `Use one of: ${examples().join(', ')}.`);
    }
    if (existsSync(folder) && (!statSync(folder).isDirectory() || readdirSync(folder).length > 0)) {
      throw new CliError(EXIT.environment, `${folder} already has files, so nothing was written.`, 'Give a new folder, or an empty one.');
    }
    const given = typeof flags['name'] === 'string' && flags['name'].trim() ? flags['name'].trim().slice(0, 100) : null;
    const name = given ?? nameFrom(basename(folder));
    const spec = typeof flags['cli'] === 'string' && flags['cli'] ? flags['cli'] : process.env['DASHAGENT_CLI_SPEC'] || `^${VERSION}`;

    // An example keeps its own name unless --name gives one.
    const files = writeProject(folder, { name, renamed: given !== null, spec, example, slug: slugFrom(basename(folder)) });
    if (!flags['no-skill']) files.push(...writeSkill(folder));
    files.sort();

    const where = relative(cwd, folder);
    const cd = `cd ${quote(where && !where.startsWith('..') && !isAbsolute(where) ? where : folder)}`;
    const commands = [`npx ${CLI_NAME} validate --json`, `npx ${CLI_NAME} dev`];
    const data = { folder, suite: join(folder, 'suite'), instructions: join(folder, 'AGENTS.md'), files, installed: false, next: [cd, 'npm install', ...commands] };
    if (flags['no-install']) return { code: EXIT.ok, data, text: written(data, name) };

    const npm = await runNpm(['install', '--no-audit', '--no-fund'], folder);
    if (npm.code === 0) {
      const done = { ...data, installed: true, next: [cd, ...commands] };
      return { code: EXIT.ok, data: done, text: written(done, name) };
    }
    const why = npm.missing ? "npm isn't installed (it isn't on PATH)" : (npm.stderr || npm.stdout).trim().split(/\r?\n/).slice(-3).join(' ');
    const fix = npm.missing
      ? 'Install Node.js 22.12 or newer (it brings npm), then run npm install in the project.'
      : `Run npm install in the project to see the whole error.${spec.startsWith('^') ? ` If the ${CLI_NAME} package isn't on npm yet, start again with --cli <path to its .tgz> or --no-install.` : ''}`;
    return {
      code: EXIT.environment,
      data: { ...data, error: { code: EXIT.environment, message: `The project is written, but npm install failed: ${why}`, fix } },
      text: `${written(data, name)}\nnpm install failed: ${why}\n${fix}`,
    };
  },
};

/** The worked examples a project can start from: those with a suite.yaml (one without would need the app's import agent). */
function examples(): string[] {
  if (!existsSync(assets.examples)) return [];
  return readdirSync(assets.examples, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(assets.examples, entry.name, 'suite.yaml')))
    .map((entry) => entry.name)
    .sort();
}

/** "my-suite" → "My suite". */
function nameFrom(folder: string): string {
  const words = folder.replace(/[-_.]+/g, ' ').trim().slice(0, 100);
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'My suite';
}

const quote = (path: string) => (/[\s"'&|;<>()$`]/.test(path) ? `"${path}"` : path);

const NAME_TOKEN = /__SUITE_NAME__/g;
/**
 * Saved under other names in the package and renamed here: npm drops `.gitignore` files from packages, and an
 * `AGENTS.md` or `CLAUDE.md` would load as instructions for any agent working on this repo's template folder.
 */
const RENAMED: Record<string, string> = { gitignore: '.gitignore', 'AGENTS.template.md': 'AGENTS.md', 'CLAUDE.template.md': 'CLAUDE.md' };

/**
 * The project's files: the template's top (AGENTS.md, CLAUDE.md, README.md, .gitignore, .vscode), the generated
 * package.json, tsconfig.json and .vscode/settings.json (they name the CLI's package), and the suite: the template's
 * starting suite, or an example. Returns the files written, relative to the project.
 */
function writeProject(
  folder: string,
  { name, renamed, spec, example, slug }: { name: string; renamed: boolean; spec: string; example: string | null; slug: string },
): string[] {
  const files: string[] = [];
  const write = (path: string, data: string | Buffer) => {
    const target = join(folder, ...path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data, { flag: 'wx' });
    files.push(path);
  };
  if (!existsSync(join(assets.template, 'suite', 'suite.yaml'))) {
    throw new CliError(EXIT.environment, 'This copy of the CLI has no project template (dist/template is missing).', 'Reinstall the CLI (npm install), or build it again from the repo (pnpm --filter @dashagent/cli build).');
  }
  for (const path of listTree(assets.template)) {
    const data = readFileSync(join(assets.template, ...path.split('/')));
    if (path === 'suite/suite.yaml') {
      if (!example) write(path, setTopLevelBlock(data.toString('utf8'), 'name', name));
    } else if (path.startsWith('suite/')) {
      if (!example) write(path, path.endsWith('.md') ? data.toString('utf8').replace(NAME_TOKEN, name) : data);
    } else {
      write(RENAMED[path] ?? path, path.endsWith('.md') ? data.toString('utf8').replace(NAME_TOKEN, name) : data);
    }
  }
  if (example) {
    const from = join(assets.examples, example);
    for (const path of listTree(from)) {
      const data = readFileSync(join(from, ...path.split('/')));
      write(`suite/${path}`, path === 'suite.yaml' && renamed ? setTopLevelBlock(data.toString('utf8'), 'name', name) : data);
    }
  }

  write(
    'package.json',
    json({
      name: slug,
      private: true,
      description: `${name}: an AI Suite for Dashagent. The suite is in suite/.`,
      scripts: { validate: `${CLI_NAME} validate`, dev: `${CLI_NAME} dev`, pack: `${CLI_NAME} pack` },
      devDependencies: { [CLI_NAME]: spec },
    }),
  );
  write('tsconfig.json', json({ extends: `${CLI_NAME}/dist/sdk/tsconfig.check.json`, include: ['suite/dashboard'] }));
  write('.vscode/settings.json', json({ 'yaml.schemas': { [`./node_modules/${CLI_NAME}/dist/suite.schema.json`]: 'suite/suite.yaml' } }));
  return files;
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Every file under `root`, relative with forward slashes, sorted. */
function listTree(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), path);
      else if (entry.isFile()) files.push(path);
    }
  };
  walk(root, '');
  return files.sort();
}

function written(data: { folder: string; instructions: string; files: string[]; installed: boolean; next: string[] }, name: string): string {
  return [
    `Started ${name} in ${data.folder}: ${data.files.length} files, the suite in suite/.${data.installed ? ' npm install done.' : ''}`,
    `Coding agent: read ${data.instructions} before anything else. It has the loop, the rules, the safety model and what done means.`,
    'Next:',
    ...data.next.map((command) => `  ${command}`),
  ].join('\n');
}
