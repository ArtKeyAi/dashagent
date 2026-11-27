import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ResponseMessage, SystemInfo } from '@dashagent/types';
import { afterEach, describe, expect, it } from 'vitest';
import { version } from '../package.json';

const bundle = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));

/** Resolves once the child has logged its start line, which it does after it listens for messages. */
function started(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes('[orchestrator] Started')) resolve();
    });
    child.once('exit', (code) => reject(new Error(`Orchestrator exited early with code ${code}.`)));
  });
}

let child: ChildProcess | undefined;
let dataDir: string | undefined;

afterEach(() => {
  if (child && child.exitCode === null && child.signalCode === null) child.kill();
  child = undefined;
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  dataDir = undefined;
});

describe('orchestrator process', () => {
  it('answers system.info over IPC and exits cleanly on system.shutdown', async () => {
    expect(existsSync(bundle), 'Build the orchestrator first: pnpm --filter @dashagent/orchestrator build').toBe(true);

    dataDir = mkdtempSync(join(tmpdir(), 'dashagent-test-'));
    const proc = fork(bundle, [], { execArgv: [], silent: true, env: { ...process.env, DASHAGENT_DATA_DIR: dataDir } });
    child = proc;
    await started(proc);

    // The orchestrator may send events first (M6b: it checks every agent at start), so wait for this request's reply.
    const answer = new Promise<unknown>((resolve) => {
      const onMessage = (message: unknown) => {
        const { type, id } = message as { type?: unknown; id?: unknown };
        if (type !== 'response' || id !== 1) return;
        proc.off('message', onMessage);
        resolve(message);
      };
      proc.on('message', onMessage);
    });
    proc.send({ type: 'request', id: 1, method: 'system.info', params: {} });
    const response = ResponseMessage.parse(await answer);
    if (!response.ok) throw new Error(`system.info failed: ${response.error.message}`);
    const info = SystemInfo.parse(response.result);
    expect(response.id).toBe(1);
    expect(info.version).toBe(version);
    expect(info.pid).toBe(proc.pid);

    const exited = once(proc, 'exit');
    proc.send({ type: 'request', id: 2, method: 'system.shutdown', params: {} });
    const [code] = await exited;
    expect(code).toBe(0);
  }, 10_000);
});
