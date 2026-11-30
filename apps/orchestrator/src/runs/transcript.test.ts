import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { openTranscript, readTranscript } from './transcript';

const dataDir = mkdtempSync(join(tmpdir(), 'dashagent-transcript-'));
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

describe('run transcripts', () => {
  it("keeps an agent's events with its text joined, and a read mid-sentence includes what's being joined", () => {
    const writer = openTranscript(dataDir, 'suite001', 'run00001', 'research');
    writer.add({ type: 'text', delta: 'Looking ' });
    writer.add({ type: 'text', delta: 'it up.' });
    writer.add({ type: 'usage', inputTokens: 10, outputTokens: 2, costUsd: null });
    writer.add({ type: 'tool', id: 't1', name: 'search', kind: 'fetch', title: 'Search the web', status: 'running' });
    writer.add({ type: 'thinking', delta: 'Two ' });
    writer.add({ type: 'thinking', delta: 'sources.' });

    // Mid-thought: the joined thinking so far comes with the read.
    expect(readTranscript(dataDir, 'suite001', 'run00001', 'research').events).toEqual([
      { type: 'text', delta: 'Looking it up.' },
      { type: 'tool', id: 't1', name: 'search', kind: 'fetch', title: 'Search the web', status: 'running' },
      { type: 'thinking', delta: 'Two sources.' },
    ]);
    writer.close();
    expect(readTranscript(dataDir, 'suite001', 'run00001', 'research')).toMatchObject({ truncated: false, events: { length: 3 } });
    expect(readTranscript(dataDir, 'suite001', 'run00001', 'orchestrator')).toEqual({ events: [], truncated: false });
  });
});
