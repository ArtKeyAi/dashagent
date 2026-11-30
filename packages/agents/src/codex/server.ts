import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readLines, spawnAgent, startTimeout, stopChild } from '../process';
import { createRpcPeer, RpcError, type RpcHandlers, type RpcPeer } from './rpc';

/** One `codex app-server` process with its JSON-RPC peer, initialized and ready for requests. */

const INIT_TIMEOUT_MS = 30_000;
const CLOSE_GRACE_MS = 5_000;

export interface CodexServer {
  rpc: RpcPeer;
  child: ChildProcessWithoutNullStreams;
  /** Resolves with the exit code once the process has ended and its output has been read. */
  exited: Promise<number | null>;
  stderrTail(): string;
  /** Closes stdin (Codex exits on EOF, children included), then kills the tree if it lingers. Safe to call twice. */
  close(): Promise<void>;
}

export interface ServerOptions {
  cwd: string;
  env: Record<string, string>;
  args: string[];
}

export const quietHandlers: Omit<RpcHandlers, 'send'> = {
  onNotification: () => {},
  onRequest: () => {},
  onMalformed: () => {},
};

export async function openServer(file: string, { cwd, env, args }: ServerOptions, handlers: Omit<RpcHandlers, 'send'>): Promise<CodexServer> {
  const child = spawnAgent(file, args, { cwd, env });
  let stderr = '';
  let closing: Promise<void> | null = null;
  // A write racing the exit fails with EPIPE; the exit itself is reported through `exited`.
  child.stdin.on('error', () => {});

  const rpc = createRpcPeer({
    ...handlers,
    onRequest(id, method, params) {
      if (handlers === quietHandlers) rpc.respondError(id, -32601, `Dashagent doesn't handle ${method}.`);
      else handlers.onRequest(id, method, params);
    },
    send(message) {
      if (!child.stdin.writable) throw new Error('Codex has exited.');
      child.stdin.write(`${JSON.stringify(message)}\n`);
    },
  });
  readLines(child.stdout, (line) => rpc.handleLine(line));
  readLines(child.stderr, (line) => {
    stderr = `${stderr}\n${line}`.slice(-1_000);
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once('close', (code) => {
      rpc.close(new Error('Codex has exited.'));
      resolve(code);
    });
  });

  const server: CodexServer = {
    rpc,
    child,
    exited,
    stderrTail: () => stderr.trim(),
    close() {
      closing ??= stopChild(child, CLOSE_GRACE_MS).then(() => exited.then(() => {}));
      return closing;
    },
  };

  try {
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    await Promise.race([
      rpc
        .request(
          'initialize',
          { clientInfo: { name: 'dashagent', title: 'Dashagent', version: '0.1.0' }, capabilities: { experimentalApi: false, requestAttestation: false } },
          INIT_TIMEOUT_MS,
        )
        .catch((error: unknown) => {
          throw error instanceof RpcError && error.timedOut ? startTimeout('Codex', INIT_TIMEOUT_MS, 'codex') : error;
        }),
      exited.then((code) => Promise.reject(new Error(server.stderrTail() || `Codex exited at start (exit code ${code}).`))),
    ]);
    rpc.notify('initialized', {});
  } catch (error) {
    await stopChild(child, 0);
    throw error;
  }
  return server;
}
