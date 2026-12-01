import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeFolder } from './scratch';
import { startDevServer, type DevServer } from './server';
import { fixtureSuite } from './test-fixture';

/** One request with exactly these headers (fetch can't set Host). */
function call(port: number, method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const sent = body === undefined ? undefined : JSON.stringify(body);
    const outgoing = request({ host: '127.0.0.1', port, method, path, headers: { ...(sent ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (response) => {
      let text = '';
      response.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
    });
    outgoing.on('error', reject);
    outgoing.end(sent);
  });
}

describe('the dev server', () => {
  let folder: string;
  let server: DevServer;
  let token: string;
  let own: string;

  beforeAll(async () => {
    folder = fixtureSuite();
    server = await startDevServer({ project: { root: folder, suite: folder, dev: join(folder, '.dashagent-dev') }, data: 'demo', watch: false, pace: 1 });
    own = `127.0.0.1:${server.port}`;
    const page = await call(server.port, 'GET', '/', { Host: own });
    token = (JSON.parse(/<script type="application\/json" id="dev-config">(.*?)<\/script>/s.exec(page.text)![1]!) as { token: string }).token;
  });

  afterAll(async () => {
    await server.close();
    removeFolder(folder);
  });

  const list = { method: 'records.list', params: { collection: 'items' } };

  it('answers the page that holds its token', async () => {
    const answer = await call(server.port, 'POST', '/call', { Host: own, Origin: `http://${own}`, 'X-Dashagent-Token': token }, list);
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.text)).toMatchObject({ ok: true, result: { total: 1 } });
  });

  it('refuses a call without the token, from another site, or to another host name', async () => {
    expect((await call(server.port, 'POST', '/call', { Host: own }, list)).status).toBe(403);
    expect((await call(server.port, 'POST', '/call', { Host: own, Origin: 'https://evil.example', 'X-Dashagent-Token': token }, list)).status).toBe(403);
    expect((await call(server.port, 'POST', '/gate', { Host: own, Origin: 'null', 'X-Dashagent-Token': token }, { runId: 'x', stepId: 'y', decision: 'approve' })).status).toBe(403);
    // DNS rebinding: a foreign name that resolves to 127.0.0.1 gets nothing, not even the page with its token.
    expect((await call(server.port, 'POST', '/call', { Host: `evil.example:${server.port}`, 'X-Dashagent-Token': token }, list)).status).toBe(403);
    const page = await call(server.port, 'GET', '/', { Host: `evil.example:${server.port}` });
    expect(page.status).toBe(403);
    expect(page.text).not.toContain(token);
    expect((await call(server.port, 'GET', '/events', { Host: own })).status).toBe(403);
  });
});
