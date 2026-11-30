import { randomBytes } from 'node:crypto';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readLines, spawnAgent, startTimeout, stopChild } from '../process';
import { SERVER_ARGS } from './launch';
import { createSseParser, ErrorBody } from './protocol';

const START_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 30_000;

export interface OpenCodeServer {
  readonly child: ChildProcessWithoutNullStreams;
  /** Resolves with the exit code once the process has ended. */
  readonly exited: Promise<number | null>;
  request(method: string, path: string, options?: { body?: unknown; query?: Record<string, string> }): Promise<unknown>;
  /** Streams `GET /api/event`. `onEnd` runs once, when the stream stops for any reason. */
  subscribe(onEvent: (raw: unknown) => void, onEnd: () => void): () => void;
  /** Closes stdin (the server exits on EOF), then kills the tree if it lingers. Safe to call twice. */
  stop(): Promise<void>;
  stderrTail(): string;
}

/** Starts `opencode serve --stdio` with a random password held only in memory. */
export async function startServer(file: string, { cwd, env }: { cwd: string; env: Record<string, string> }): Promise<OpenCodeServer> {
  const password = randomBytes(24).toString('base64url');
  const child = spawnAgent(file, SERVER_ARGS, { cwd, env: { ...env, OPENCODE_PASSWORD: password } });
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
  let tail = '';
  child.stdin.on('error', () => {});
  readLines(child.stderr, (line) => {
    tail = `${tail}\n${line}`.slice(-1_000);
  });
  const exited = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));

  let base: string;
  try {
    base = await new Promise<string>((resolve, reject) => {
      // No terminal advice: the app's private copy isn't on PATH.
      const timer = setTimeout(() => reject(startTimeout('The model engine', START_TIMEOUT_MS, null)), START_TIMEOUT_MS);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      void exited.then((code) => {
        clearTimeout(timer);
        reject(new Error(tail.trim() || `The model engine exited at start (exit code ${code}).`));
      });
      readLines(child.stdout, (line) => {
        try {
          const url = (JSON.parse(line) as { url?: unknown }).url;
          if (typeof url === 'string') {
            clearTimeout(timer);
            resolve(url);
          }
        } catch {
          // Only the first JSON line with a URL matters.
        }
      });
    });
  } catch (error) {
    await stopChild(child, 0);
    throw error;
  }

  async function request(method: string, path: string, { body, query }: { body?: unknown; query?: Record<string, string> } = {}): Promise<unknown> {
    const url = new URL(path, base);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    const response = await fetch(url, {
      method,
      headers: { authorization: auth, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }
    if (!response.ok) {
      const parsed = ErrorBody.safeParse(json);
      throw new Error(`The model engine answered ${response.status} to ${method} ${path}${parsed.success ? `: ${parsed.data.message}` : '.'}`);
    }
    return json;
  }

  function subscribe(onEvent: (raw: unknown) => void, onEnd: () => void): () => void {
    const controller = new AbortController();
    const parse = createSseParser();
    void (async () => {
      try {
        const response = await fetch(new URL('/api/event', base), { headers: { authorization: auth, accept: 'text/event-stream' }, signal: controller.signal });
        if (!response.ok || !response.body) return;
        const decoder = new TextDecoder();
        for await (const chunk of response.body) {
          for (const payload of parse(decoder.decode(chunk as Uint8Array, { stream: true }))) {
            let raw: unknown;
            try {
              raw = JSON.parse(payload);
            } catch {
              raw = { unreadable: true };
            }
            try {
              onEvent(raw);
            } catch (error) {
              console.error('[agents] Model engine event handling failed:', error);
            }
          }
        }
      } catch {
        // Aborted by `stop`, or the server went away; `onEnd` reports it either way.
      } finally {
        onEnd();
      }
    })();
    return () => controller.abort();
  }

  let stopping: Promise<void> | null = null;
  return {
    child,
    exited,
    request,
    subscribe,
    stop() {
      stopping ??= (async () => {
        await stopChild(child, 3_000);
        await exited;
      })();
      return stopping;
    },
    stderrTail: () => tail.trim(),
  };
}
