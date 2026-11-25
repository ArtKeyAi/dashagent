import { dashboardSdk, type InputField } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { checkCall, type CallFacts } from './call';
import { globRegExp, pathProblem } from './paths';

const field = (id: string, type: InputField['type'], extra: Partial<InputField> = {}): InputField => ({
  id,
  type,
  title: id,
  description: null,
  required: false,
  default: null,
  options: [],
  ...extra,
});

const facts: CallFacts = {
  inputs: [field('topic', 'text', { required: true, default: 'Green tea' }), field('count', 'number')],
  parameters: [field('tone', 'choice', { options: ['Calm', 'Bold'] }), field('length', 'number')],
  keys: ['SEO_API_KEY'],
  domains: ['api.example.com', '*.seo.test', 'localhost:8080'],
  scripts: ['scripts/check-links.py', 'bin/report.mjs'],
  runIds: ['run00001'],
};

const ours = 'run00001';
const theirs = 'run99999';

/** Every SDK method, once allowed and once refused (with part of the reason). */
const cases: Record<string, { allowed: unknown; refused: unknown; reason: string }> = {
  'pipeline.get': { allowed: {}, refused: 'all', reason: 'expected object' },
  'runs.list': { allowed: { limit: 20 }, refused: { limit: 0 }, reason: 'limit' },
  'runs.get': { allowed: { runId: ours }, refused: { runId: theirs }, reason: "isn't one of this pipeline's runs" },
  'runs.start': { allowed: { inputs: { topic: 'Tea', count: 3 } }, refused: { inputs: { count: 'three' } }, reason: 'count must be a number' },
  'runs.task': { allowed: { title: 'Find topics', prompt: 'List five.', tier: 'fast' }, refused: { title: 'Find topics', prompt: '' }, reason: 'prompt' },
  'runs.script': { allowed: { path: 'scripts/check-links.py', args: ['--fast'] }, refused: { path: 'agents/ideas.md' }, reason: "isn't a script" },
  'runs.stop': { allowed: { runId: ours }, refused: { runId: theirs }, reason: "isn't one of this pipeline's runs" },
  'runs.resume': { allowed: { runId: ours }, refused: { runId: 'nope' }, reason: 'runId' },
  'runs.decide': {
    allowed: { runId: ours, stepId: 'publish', decision: 'approve' },
    refused: { runId: theirs, stepId: 'publish', decision: 'approve' },
    reason: "isn't one of this pipeline's runs",
  },
  'runs.answer': {
    allowed: { runId: ours, requestId: 'ideas:1', answer: { type: 'permission', decision: 'allow' } },
    refused: { runId: ours, requestId: 'ideas:1', answer: { type: 'maybe' } },
    reason: 'answer',
  },
  'runs.feedback': {
    allowed: { runId: ours, verdict: 'comment', comment: 'Shorter, please.' },
    refused: { runId: theirs, verdict: 'approve', comment: null },
    reason: "isn't one of this pipeline's runs",
  },
  'runs.undo': { allowed: {}, refused: [], reason: 'expected object' },
  'runs.estimate': { allowed: undefined, refused: 'now', reason: 'expected object' },
  'files.list': { allowed: { glob: 'data/**/*.json' }, refused: { glob: '../**' }, reason: '. or .. parts' },
  'files.read': { allowed: { path: 'notes/draft.md' }, refused: { path: 'C:/Windows/win.ini' }, reason: 'relative to the pipeline folder' },
  'files.write': { allowed: { path: 'data/backlinks.json', text: '[]' }, refused: { path: '.claude/settings.json', text: '{}' }, reason: 'generates this file' },
  'files.delete': { allowed: { path: 'data/old.json' }, refused: { path: 'CLAUDE.md' }, reason: 'generates this file' },
  'net.fetch': {
    allowed: { url: 'https://api.example.com/v1/rank', keyHeaders: [{ header: 'Authorization', key: 'SEO_API_KEY', format: 'Bearer {key}' }] },
    refused: { url: 'https://api.example.com/v1/rank', keyHeaders: [{ header: 'Authorization', key: 'OPENAI_API_KEY' }] },
    reason: "OPENAI_API_KEY isn't a key this pipeline declares",
  },
  'files.open': { allowed: { path: 'notes/published.md' }, refused: { path: '.git/config' }, reason: '.git folders are off limits' },
  'files.reveal': { allowed: { path: 'notes' }, refused: { path: 'notes\\draft.md' }, reason: 'forward slashes' },
  'parameters.get': { allowed: {}, refused: 7, reason: 'expected object' },
  'parameters.save': { allowed: { values: { tone: 'Bold' } }, refused: { values: { voice: 'loud' } }, reason: 'no parameter "voice"' },
  'changes.list': { allowed: {}, refused: 'x', reason: 'expected object' },
  'changes.undo': { allowed: {}, refused: false, reason: 'expected object' },
  'chat.get': { allowed: {}, refused: 1, reason: 'expected object' },
  'chat.send': { allowed: { text: 'Find three new topics.' }, refused: { text: 'x'.repeat(20_001) }, reason: 'text' },
  // M5b: shape checks only for now; M5b task 6 adds the pipeline checks (collections, workflows, agents, always-ask gates).
  'approvals.show': { allowed: { runId: ours, stepId: 'publish' }, refused: { runId: ours }, reason: 'stepId' },
  'records.collections': { allowed: {}, refused: 'x', reason: 'expected object' },
  'records.list': { allowed: { collection: 'backlinks', limit: 50 }, refused: { collection: 'Back Links' }, reason: 'collection' },
  'records.get': { allowed: { collection: 'backlinks', id: 'a' }, refused: { collection: 'backlinks' }, reason: 'id' },
  'records.upsert': { allowed: { collection: 'backlinks', fields: { status: 'found' } }, refused: { collection: 'backlinks', fields: { status: {} } }, reason: 'fields' },
  'records.delete': { allowed: { collection: 'backlinks', id: 'a' }, refused: { collection: 'backlinks', id: '' }, reason: 'id' },
  'records.history': { allowed: { collection: 'rankings', field: 'rank' }, refused: { collection: 'rankings', limit: 0 }, reason: 'limit' },
};

describe('checkCall', () => {
  it('has a case for every SDK method', () => {
    expect(Object.keys(cases).sort()).toEqual(Object.keys(dashboardSdk).sort());
  });

  it.each(Object.entries(cases))('%s: allows a good call and refuses a bad one with a reason', (method, { allowed, refused, reason }) => {
    const ok = checkCall(facts, { method, params: allowed });
    expect(ok, JSON.stringify(ok)).toMatchObject({ ok: true, method });
    const no = checkCall(facts, { method, params: refused });
    expect(no.ok).toBe(false);
    if (!no.ok) expect(no.reason).toContain(reason);
  });

  it('refuses a method the SDK lacks, and an inherited name', () => {
    expect(checkCall(facts, { method: 'keys.list', params: {} })).toEqual({ ok: false, reason: 'There is no dashboard call "keys.list".' });
    expect(checkCall(facts, { method: 'toString', params: {} }).ok).toBe(false);
  });

  it('returns checked values: inputs with defaults, extra fields dropped as zod does', () => {
    const start = checkCall(facts, { method: 'runs.start', params: { inputs: { count: 2 }, colour: 'red' } });
    expect(start).toEqual({ ok: true, method: 'runs.start', params: { inputs: { topic: 'Green tea', count: 2 } } });
    const save = checkCall(facts, { method: 'parameters.save', params: { values: { length: 'long' } } });
    expect(save).toMatchObject({ ok: false, reason: 'parameters.save: length must be a number.' });
  });

  it("sends keys only to the pipeline's declared domains, and anything without keys anywhere", () => {
    const keyHeaders = [{ header: 'X-Key', key: 'SEO_API_KEY' }];
    const fetch = (url: string, withKeys = true) => checkCall(facts, { method: 'net.fetch', params: { url, ...(withKeys ? { keyHeaders } : {}) } });
    expect(fetch('https://API.example.com:443/v1').ok).toBe(true);
    expect(fetch('https://eu.rank.seo.test/x').ok).toBe(true);
    expect(fetch('http://localhost:8080/x').ok).toBe(true);
    expect(fetch('https://seo.test/x')).toMatchObject({ ok: false, reason: expect.stringContaining('Declare it under domains:') });
    expect(fetch('https://api.example.com.evil.test/x').ok).toBe(false);
    expect(fetch('http://localhost:9090/x').ok).toBe(false);
    expect(fetch('https://anywhere.test/x', false).ok).toBe(true);
  });

  it('only fetches http and https', () => {
    expect(checkCall(facts, { method: 'net.fetch', params: { url: 'file:///C:/secret.txt' } })).toMatchObject({ ok: false, reason: expect.stringContaining('http') });
    expect(checkCall(facts, { method: 'net.fetch', params: { url: 'http://127.0.0.1:8080/x' } }).ok).toBe(true);
  });
});

describe('paths', () => {
  it('refuses every way out of the folder and the Windows tricks, ignoring case', () => {
    for (const path of ['../x', 'a/../../x', '/etc/passwd', 'C:/x', 'c:x', 'a//b', 'a/', './a', 'a\u0000b', 'a:stream', 'NUL', 'con.txt', 'data/aux.json', '.GIT/config', 'x/.git/HEAD', 'a. /b', 'a./b']) {
      expect(pathProblem(path, 'read'), path).not.toBeNull();
    }
    for (const path of ['claude.md', 'OpenCode.jsonc', '.Claude/settings.json', '.codex', '.agents/skills/x/SKILL.md', '.opencode/agent/a.md']) {
      expect(pathProblem(path, 'write'), path).not.toBeNull();
      expect(pathProblem(path, 'read'), path).toBeNull();
    }
    expect(pathProblem('docs/CLAUDE.md', 'write')).toBeNull();
    expect(pathProblem('data/backlinks 2026.json', 'write')).toBeNull();
  });

  it('matches globs within folders and across them', () => {
    expect(globRegExp('data/*.json').test('data/a.json')).toBe(true);
    expect(globRegExp('data/*.json').test('data/x/a.json')).toBe(false);
    expect(globRegExp('**/*.md').test('notes/drafts/a.md')).toBe(true);
    expect(globRegExp('**/*.md').test('a.md')).toBe(true);
    expect(globRegExp('data/**').test('data/x/y.json')).toBe(true);
    expect(globRegExp('report-?.csv').test('REPORT-1.csv')).toBe(true);
    expect(globRegExp('a+b.txt').test('aab.txt')).toBe(false);
  });
});
