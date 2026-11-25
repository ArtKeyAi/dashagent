import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NO_DECLARES } from '@dashagent/pipeline';
import type { PipelineDeclares } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { missingSetup, readSetup, saveSetup, setupFile, setupState } from './setup';

const declares: PipelineDeclares = {
  ...NO_DECLARES,
  setup: [
    { id: 'brand', type: 'text', title: 'Brand name', description: null, required: true, default: null, options: [] },
    { id: 'tone', type: 'choice', title: 'Tone', description: null, required: true, default: 'Friendly', options: ['Formal', 'Friendly'] },
  ],
  keys: [
    { name: 'OPENAI_API_KEY', title: 'OpenAI', description: null, required: true },
    { name: 'EXTRA_KEY', title: 'EXTRA_KEY', description: null, required: false },
  ],
};

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'dash-setup-'));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe('setup', () => {
  it('names what is missing until required fields and keys are filled in and stored', () => {
    const empty = readSetup(dataDir, 'pipe0001');
    expect(missingSetup(declares, empty, [])).toEqual(['Brand name', 'the OpenAI key (OPENAI_API_KEY)']);

    saveSetup(dataDir, 'pipe0001', { version: 1, values: { brand: 'Acme' }, keys: { OPENAI_API_KEY: 'MY_OPENAI' } });
    const saved = readSetup(dataDir, 'pipe0001');
    expect(missingSetup(declares, saved, [])).toEqual(["the OpenAI key (OPENAI_API_KEY): MY_OPENAI isn't in the keychain"]);
    expect(missingSetup(declares, saved, ['MY_OPENAI'])).toEqual([]);
    expect(setupState(declares, saved, ['MY_OPENAI'])).toMatchObject({
      values: { brand: 'Acme' },
      keys: [
        { name: 'OPENAI_API_KEY', boundTo: 'MY_OPENAI', stored: true },
        { name: 'EXTRA_KEY', boundTo: null, stored: false },
      ],
      complete: true,
    });

    writeFileSync(setupFile(dataDir, 'pipe0001'), '{ "version": 2 }');
    expect(readSetup(dataDir, 'pipe0001')).toEqual({ version: 1, values: {}, keys: {} });
  });
});
