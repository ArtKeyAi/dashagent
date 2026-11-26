// The fake sink for the SEO test pipeline: `node test-sink/sink.mjs <log.jsonl> [--port N] [--tokens name=value,...]`.
// Listens on 127.0.0.1 (any free port by default) and prints `listening http://127.0.0.1:<port>` first. Every request
// is logged as one JSON line: when, method, path, which token was accepted (its name, never its value) and the body's
// size. Without an accepted bearer token it answers 401, except `GET /stats?post=<slug>`: a post's views, read-only and
// public, which grow by a fixed rule each time they're asked for (M6, for `scripts/check-views.mjs`). Not under
// scripts/ or bin/, so a dashboard can't run it.
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const log = args.find((arg, index) => !arg.startsWith('--') && !args[index - 1]?.startsWith('--'));
if (!log) {
  console.error('Usage: node test-sink/sink.mjs <log.jsonl> [--port N] [--tokens name=value,...]');
  process.exit(1);
}
// `name=value` entries; a bare value is named by its position.
const tokens = (option('--tokens') ?? '')
  .split(',')
  .filter(Boolean)
  .map((entry, index) => {
    const at = entry.indexOf('=');
    return at > 0 ? [entry.slice(0, at), entry.slice(at + 1)] : [String(index), entry];
  });

let count = 0;
// How often each post's stats were read: its views are a fixed function of that, so every run sees them grow.
const reads = new Map();
const viewsOf = (post) => {
  const n = (reads.get(post) ?? 0) + 1;
  reads.set(post, n);
  const base = [...post].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 200;
  return base + 40 * n + n * n;
};

const server = createServer((request, response) => {
  let bytes = 0;
  request.on('data', (chunk) => (bytes += chunk.length));
  request.on('end', () => {
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    const token = tokens.find(([, value]) => value === bearer)?.[0] ?? null;
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    appendFileSync(log, `${JSON.stringify({ at: Date.now(), method: request.method, path, token, bytes })}\n`);
    response.setHeader('content-type', 'application/json');
    if (request.method === 'GET' && path === '/stats') {
      const post = url.searchParams.get('post');
      if (!post) {
        response.writeHead(400).end(JSON.stringify({ ok: false, error: 'Name the post: /stats?post=<slug>.' }));
        return;
      }
      response.writeHead(200).end(JSON.stringify({ ok: true, post, views: viewsOf(post) }));
      return;
    }
    if (token === null) {
      response.writeHead(401).end(JSON.stringify({ ok: false, error: 'A valid bearer token is needed.' }));
      return;
    }
    count += 1;
    const { port } = server.address();
    response.writeHead(200).end(JSON.stringify({ ok: true, url: `http://127.0.0.1:${port}${path}/${count}` }));
  });
});
server.listen(Number(option('--port') ?? 0), '127.0.0.1', () => console.log(`listening http://127.0.0.1:${server.address().port}`));
