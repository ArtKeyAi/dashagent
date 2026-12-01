import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dsuiteFiles, readDsuite } from '@dashagent/importer/dsuite';
import { foldLogs, loadSuite, parseRecordsOut, recordsInText } from '@dashagent/suite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { assets } from '../assets';
import { CliError, EXIT } from '../output';
import { publishDeps, realRunner, type Runner } from '../publish/runner';
import { Submission } from '../publish/submission';
import { cli, suiteFiles, tempDir, writeFiles } from '../test-helpers';
import { readDoc } from './docs';
import { filterLog, logFilter, parseLog } from './log';
import { openDeps } from './open';

/** Each command through `main()`: its JSON (`ok`, `command` and its documented fields) and its exit codes. */

const hasSdk = existsSync(join(assets.sdk, 'tsconfig.check.json'));

describe('new', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('writes the project, and the starting suite validates green', async () => {
    // The default spec, whatever the environment sets.
    vi.stubEnv('DASHAGENT_CLI_SPEC', '');
    const dir = tempDir();
    const made = await cli(['new', join(dir, 'demo'), '--no-install', '--name', 'Lead desk: "demo"']);
    expect(made.code).toBe(EXIT.ok);
    expect(made.json).toMatchObject({ ok: true, command: 'new', folder: join(dir, 'demo'), suite: join(dir, 'demo', 'suite'), installed: false });
    const files = made.json['files'] as string[];
    for (const file of ['AGENTS.md', 'CLAUDE.md', 'README.md', '.gitignore', 'package.json', 'tsconfig.json', '.vscode/settings.json', '.vscode/extensions.json']) expect(files).toContain(file);
    for (const file of ['suite/suite.yaml', 'suite/AGENTS.md', 'suite/dashboard/App.tsx', 'suite/dashboard/pages/Home.tsx', '.claude/skills/dashagent-suite/SKILL.md', '.agents/skills/dashagent-suite/SKILL.md']) {
      expect(files).toContain(file);
    }
    expect(made.json['next']).toContain('npm install');
    const pkg = JSON.parse(readFileSync(join(dir, 'demo', 'package.json'), 'utf8'));
    expect(pkg).toMatchObject({ private: true, devDependencies: { dashagent: '^0.0.0-dev' }, scripts: { validate: 'dashagent validate' } });

    const loaded = await loadSuite(join(dir, 'demo', 'suite'));
    expect(loaded.ok && loaded.suite.name).toBe('Lead desk: "demo"');
    expect(loaded.ok && loaded.suite.actions.map((action) => [action.name, action.quick, action.gate?.kind ?? null])).toEqual([
      ['score-leads', true, null],
      ['send-follow-up', false, 'send'],
    ]);

    const fast = await cli(['validate', join(dir, 'demo'), '--no-dashboard']);
    expect(fast).toMatchObject({ code: EXIT.ok, json: { ok: true, command: 'validate', problems: [], counts: { errors: 0, warnings: 0 } } });
    expect(fast.json['suite']).toMatchObject({ name: 'Lead desk: "demo"', version: '0.1.0', folder: join(dir, 'demo', 'suite') });
    if (hasSdk) expect(await cli(['validate', join(dir, 'demo')])).toMatchObject({ code: EXIT.ok, json: { problems: [] } });
  }, 60_000);

  it("the starting suite's sample rows fold with no problems, and its two actions change them as the app expects", async () => {
    const suite = join(tempDir(), 'suite');
    cpSync(join(assets.template, 'suite'), suite, { recursive: true });
    const loaded = await loadSuite(suite);
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
    const spec = loaded.suite.collections[0]!;
    const path = 'data/leads/edits-2026-12-01.jsonl';
    const { rows, problems } = foldLogs(spec, [{ path, text: readFileSync(join(suite, path), 'utf8') }]);
    expect(problems).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(3);

    const run = (script: string, args: string[] = []) => {
      const records = join(suite, '..', `${script}.records`);
      writeFileSync(`${records}.json`, recordsInText([{ name: 'leads', rows }]));
      writeFileSync(`${records}.jsonl`, '');
      const env = { ...process.env, DASHAGENT_RECORDS_IN: `${records}.json`, DASHAGENT_RECORDS_OUT: `${records}.jsonl` };
      const stdout = execFileSync(process.execPath, [`scripts/${script}.mjs`, ...args], { cwd: suite, env, encoding: 'utf8' });
      return { stdout, ...parseRecordsOut(readFileSync(`${records}.jsonl`, 'utf8'), [spec]) };
    };
    const scored = run('score-leads');
    expect(scored.stdout).toMatch(/^RESULT: Scored \d+ open leads\.$/m);
    expect(scored.problems).toEqual([]);
    expect(scored.changes.length).toBeGreaterThan(0);
    expect(scored.changes.every((change) => typeof change.fields?.['score'] === 'number')).toBe(true);
    const sent = run('send-follow-up', ['Contoso']);
    expect(sent.problems).toEqual([]);
    expect(sent.changes).toEqual([{ collection: 'leads', op: 'upsert', id: 'Contoso', fields: { stage: 'contacted' } }]);
    expect(readFileSync(join(suite, 'outbox', 'contoso.md'), 'utf8')).toContain('Contoso');
  });

  it('refuses a folder with files, a missing folder and an unknown example', async () => {
    const dir = writeFiles(tempDir(), { 'notes.txt': 'mine' });
    expect(await cli(['new', dir, '--no-install'])).toMatchObject({ code: EXIT.environment, json: { ok: false, command: 'new', error: { code: EXIT.environment } } });
    expect(readdirSync(dir)).toEqual(['notes.txt']);
    expect((await cli(['new', '--no-install'])).code).toBe(EXIT.usage);
    expect((await cli(['new', join(tempDir(), 'x'), '--example', 'nope', '--no-install'])).code).toBe(EXIT.usage);
  });
});

describe('pack', () => {
  it("writes the app's own export: the files dsuiteFiles picks, without data", async () => {
    const dir = writeFiles(tempDir(), suiteFiles({ 'data/notes/edits-2026-12-01.jsonl': '' }));
    const out = tempDir();
    const packed = await cli(['pack', dir, '--out', out]);
    expect(packed.code).toBe(EXIT.ok);
    expect(packed.json).toMatchObject({ ok: true, command: 'pack', file: join(out, 'tiny-1.0.0.dsuite'), files: 3, problems: [] });
    const loaded = await loadSuite(dir);
    if (!loaded.ok) throw new Error('fixture');
    const manifest = await readDsuite(packed.json['file'] as string, join(tempDir(), 'unpacked'));
    expect(Object.keys(manifest.files).sort()).toEqual((await dsuiteFiles(dir, loaded.suite, false, false)).sort());
    expect(Object.keys(manifest.files)).not.toContain('data/notes/edits-2026-12-01.jsonl');
  });

  it('writes nothing when validate finds errors', async () => {
    const dir = writeFiles(tempDir(), suiteFiles({ 'scripts/tidy.mjs': 'const = ;\n' }));
    const out = tempDir();
    const packed = await cli(['pack', dir, '--out', out]);
    expect(packed).toMatchObject({ code: EXIT.problems, json: { ok: false, command: 'pack', file: null } });
    expect((packed.json['problems'] as unknown[]).length).toBeGreaterThan(0);
    expect(readdirSync(out)).toEqual([]);
  });
});

describe('validate', () => {
  it('exits 1 with the problems, and 3 when there is no suite', async () => {
    const dir = writeFiles(tempDir(), suiteFiles({ 'suite.yaml': 'name: Tiny\ncolour: blue\n' }));
    const result = await cli(['validate', dir, '--no-dashboard']);
    expect(result).toMatchObject({ code: EXIT.problems, json: { ok: false, command: 'validate', suite: { name: null, folder: dir } } });
    expect((result.json['counts'] as { errors: number }).errors).toBeGreaterThan(0);
    const empty = await cli(['validate', tempDir()]);
    expect(empty).toMatchObject({ code: EXIT.environment, json: { ok: false, command: 'validate', error: { code: EXIT.environment } } });
  });
});

describe('docs', () => {
  it('prints a topic or its path, and refuses an unknown or missing one', async () => {
    const docs = writeFiles(tempDir(), { 'reference.md': '# Reference\n' });
    expect(readDoc('reference', false, docs, join(docs, 'llms-full.txt'))).toMatchObject({ code: EXIT.ok, data: { topic: 'reference', text: '# Reference\n' } });
    expect(readDoc('reference', true, docs, join(docs, 'llms-full.txt')).data).toEqual({ topic: 'reference', path: join(docs, 'reference.md') });
    expect(() => readDoc(null, false, docs, join(docs, 'llms-full.txt'))).toThrow(CliError);
    expect(() => readDoc('authoring', false, docs, join(docs, 'llms-full.txt'))).toThrowError(expect.objectContaining({ code: EXIT.environment }));
    expect(await cli(['docs', 'nope'])).toMatchObject({ code: EXIT.usage, json: { ok: false, command: 'docs' } });
  });
});

describe('skill', () => {
  it('adds the skill to both agent folders, and refuses anything but add', async () => {
    const dir = writeFiles(tempDir(), { 'package.json': '{}', ...Object.fromEntries(Object.entries(suiteFiles()).map(([path, data]) => [`suite/${path}`, data])) });
    const added = await cli(['skill', 'add', dir]);
    expect(added).toMatchObject({ code: EXIT.ok, json: { ok: true, command: 'skill' } });
    expect(added.json['written']).toEqual(expect.arrayContaining(['.claude/skills/dashagent-suite/SKILL.md', '.agents/skills/dashagent-suite/SKILL.md']));
    expect(readFileSync(join(dir, '.claude', 'skills', 'dashagent-suite', 'SKILL.md'), 'utf8')).toMatch(/^---\nname: dashagent-suite\ndescription: /);
    expect((await cli(['skill', 'remove', dir])).code).toBe(EXIT.usage);
  });
});

describe('log', () => {
  const t = (seconds: number) => new Date(Date.UTC(2026, 11, 1, 9, 0, seconds)).toISOString();
  const lines = [
    { v: 1, t: t(0), source: 'dev', type: 'build', ok: true, ms: 120, problems: [], warnings: [] },
    { v: 1, t: t(1), source: 'dev', type: 'call', method: 'records.list', params: '{}', ok: true, result: '3 rows', error: null, ms: 4 },
    { v: 1, t: t(2), source: 'dev', type: 'call', method: 'actions.run', params: '{}', ok: false, result: null, error: 'No such action', ms: 2 },
    { v: 1, t: t(3), source: 'dev', type: 'net', method: 'GET', url: 'https://api.example.com/', status: null, ms: 1, keyHeaders: ['API_TOKEN'], refused: 'not a declared domain' },
    { v: 1, t: t(4), source: 'dev', type: 'gate', target: 'action:send', kind: 'send', label: null, state: 'rejected', runId: null },
    { v: 1, t: t(5), source: 'dev', type: 'console', level: 'log', message: 'hello' },
  ];
  const text = `${lines.map((line) => JSON.stringify(line)).join('\n')}\nnot json\n{"v":1,"type":"mystery"}\n`;
  const now = Date.parse(t(5));

  it('filters by type, time, errors and tail', () => {
    const entries = parseLog(text);
    expect(entries).toHaveLength(6);
    expect(filterLog(entries, logFilter({ type: ['call'] }, now)).map((entry) => entry.type)).toEqual(['call', 'call']);
    expect(filterLog(entries, logFilter({ errors: true }, now)).map((entry) => entry.t)).toEqual([t(2), t(3), t(4)]);
    expect(filterLog(entries, logFilter({ since: '3s' }, now)).map((entry) => entry.t)).toEqual([t(2), t(3), t(4), t(5)]);
    expect(filterLog(entries, logFilter({ since: t(4) }, now))).toHaveLength(2);
    expect(filterLog(entries, logFilter({ tail: '2' }, now)).map((entry) => entry.type)).toEqual(['gate', 'console']);
    expect(() => logFilter({ type: ['nope'] }, now)).toThrow(CliError);
    expect(() => logFilter({ since: 'yesterday' }, now)).toThrow(CliError);
  });

  it("reads the project's log through the CLI, and exits 3 when there is none", async () => {
    const dir = writeFiles(tempDir(), { 'package.json': '{}', ...Object.fromEntries(Object.entries(suiteFiles()).map(([path, data]) => [`suite/${path}`, data])) });
    expect(await cli(['log', dir])).toMatchObject({ code: EXIT.environment, json: { ok: false, command: 'log' } });
    mkdirSync(join(dir, '.dashagent-dev'));
    writeFileSync(join(dir, '.dashagent-dev', 'dev-log.jsonl'), text);
    const read = await cli(['log', dir, '--errors', '--tail', '2']);
    expect(read).toMatchObject({ code: EXIT.ok, json: { ok: true, command: 'log', file: join(dir, '.dashagent-dev', 'dev-log.jsonl') } });
    expect((read.json['entries'] as Array<{ type: string }>).map((entry) => entry.type)).toEqual(['net', 'gate']);
    expect((await cli(['log', dir, '--app'])).code).toBe(EXIT.environment);
  });
});

describe('open', () => {
  const launch = openDeps.launch;
  afterEach(() => {
    openDeps.launch = launch;
  });

  it('hands the dev link to the system, and exits 3 when it fails', async () => {
    const dir = writeFiles(tempDir(), suiteFiles());
    const sent: string[] = [];
    openDeps.launch = async (url) => (sent.push(url), { code: 0, stdout: '', stderr: '', missing: false });
    const opened = await cli(['open', dir]);
    expect(opened).toMatchObject({ code: EXIT.ok, json: { ok: true, command: 'open', link: `dashagent://dev?folder=${encodeURIComponent(dir)}`, log: join(dir, '.dashagent-dev', 'app-log.jsonl') } });
    expect(sent).toEqual([opened.json['link']]);
    openDeps.launch = async () => ({ code: 1, stdout: '', stderr: 'no handler', missing: false });
    expect(await cli(['open', dir])).toMatchObject({ code: EXIT.environment, json: { ok: false, error: { code: EXIT.environment } } });
  });
});

describe('publish', () => {
  afterEach(() => {
    publishDeps.runner = realRunner;
  });

  const commit = 'c'.repeat(40);
  /** A repo on GitHub with v1.0.0 tagged and pushed, and gh signed in: answers by the command, records every call. */
  function fakeRepo(root: string, calls: string[][]): Runner {
    return async (program, args) => {
      calls.push([program, ...args]);
      const ok = (stdout = '') => ({ code: 0, stdout, stderr: '', missing: false });
      const line = args.join(' ');
      if (program === 'git') {
        if (line === 'rev-parse --show-toplevel') return ok(`${root.replaceAll('\\', '/')}\n`);
        if (line === 'rev-parse --show-prefix') return ok('suite/\n');
        if (line === 'remote get-url origin') return ok('git@github.com:example-author/tiny-suite.git\n');
        if (line.startsWith('rev-parse -q --verify refs/tags/v1.0.0')) return ok(`${commit}\n`);
        if (line.startsWith('ls-remote')) return ok(`${'d'.repeat(40)}\trefs/tags/v1.0.0\n${commit}\trefs/tags/v1.0.0^{}\n`);
        return ok();
      }
      if (line === 'api user --jq .login') return ok('example-author\n');
      if (line.endsWith('--jq .default_branch')) return ok('main\n');
      if (line.includes('git/ref/heads/main')) return ok(`${'e'.repeat(40)}\n`);
      if (line.includes('/forks')) return ok('example-author/awesome-suites\n');
      if (line.startsWith('pr create')) return ok('https://github.com/ArtKeyAi/awesome-suites/pull/7\n');
      if (line.includes('--jq .sha')) return { code: 1, stdout: '', stderr: 'Not Found', missing: false };
      return ok();
    };
  }
  const project = () =>
    writeFiles(tempDir(), {
      'package.json': '{}',
      'screenshots/home.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
      ...Object.fromEntries(Object.entries(suiteFiles()).map(([path, data]) => [`suite/${path}`, data])),
    });
  const flags = (dir: string) => [dir, '--tagline', 'Keeps notes tidy.', '--category', 'operations', '--screenshot', join(dir, 'screenshots', 'home.png')];

  it('without --yes changes nothing, exits 4 and prepares a submission that parses', async () => {
    const dir = project();
    const before = readdirSync(dir).sort();
    const calls: string[][] = [];
    publishDeps.runner = fakeRepo(dir, calls);
    const result = await cli(['publish', ...flags(dir)]);
    expect(result.code).toBe(EXIT.waiting);
    expect(result.json).toMatchObject({ ok: false, command: 'publish', slug: 'tiny', pullRequest: null });
    expect(calls.every(([program]) => program === 'git')).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(before);
    const submission = Submission.parse(parse(result.json['submission'] as string));
    expect(submission).toMatchObject({
      slug: 'tiny',
      version: '1.0.0',
      repo: 'https://github.com/example-author/tiny-suite',
      path: 'suite',
      tag: 'v1.0.0',
      commit,
      listing: { tagline: 'Keeps notes tidy.', category: 'operations', screenshots: ['screenshots/home.png'] },
      author: { name: 'example-author' },
    });
    expect((result.json['steps'] as string[]).at(-1)).toContain('https://github.com/ArtKeyAi/awesome-suites/new/main?filename=suites%2Ftiny.yaml');
  });

  it("exits 1 with what isn't ready: no tagline, an unknown category, an unpushed tag", async () => {
    const dir = project();
    publishDeps.runner = async (program, args) =>
      args[0] === 'ls-remote' ? { code: 0, stdout: '', stderr: '', missing: false } : fakeRepo(dir, [])(program, args, { cwd: dir });
    const result = await cli(['publish', dir, '--category', 'nope']);
    expect(result).toMatchObject({ code: EXIT.problems, json: { ok: false, command: 'publish', submission: null } });
    const messages = (result.json['problems'] as Array<{ message: string }>).map((problem) => problem.message).join('\n');
    expect(messages).toContain('needs a tagline');
    expect(messages).toContain('category "nope"');
    expect(messages).toContain("isn't on GitHub yet");
  });

  it('with --yes and gh signed in, adds the file in a fork and opens the pull request', async () => {
    const dir = project();
    const calls: string[][] = [];
    publishDeps.runner = fakeRepo(dir, calls);
    const result = await cli(['publish', ...flags(dir), '--yes']);
    expect(result).toMatchObject({ code: EXIT.ok, json: { ok: true, pullRequest: 'https://github.com/ArtKeyAi/awesome-suites/pull/7' } });
    const put = calls.find((call) => call.includes('PUT'))!;
    expect(put).toContain('repos/example-author/awesome-suites/contents/suites/tiny.yaml');
    const content = put.find((arg) => arg.startsWith('content='))!.slice('content='.length);
    expect(Buffer.from(content, 'base64').toString('utf8')).toBe(result.json['submission']);
  });
});
