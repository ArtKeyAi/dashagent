// Publishes a post to the (fake) blog: `node scripts/publish.mjs posts/<slug>.md`. It posts to the test sink at
// SINK_URL with PUBLISH_TOKEN, which only this script gets, after its publish gate. Then it marks the post published
// in the `posts` collection through DASHAGENT_RECORDS_OUT.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const path = process.argv[2];
const sink = process.env.SINK_URL?.replace(/\/+$/, '');
const token = process.env.PUBLISH_TOKEN;
if (!token) fail("PUBLISH_TOKEN isn't set: only the publish script gets it, after its gate is approved. Nothing was sent.");
if (!sink) fail("SINK_URL isn't set: set up the sink's address in the pipeline's keys. Nothing was sent.");
if (!path || !path.endsWith('.md')) fail('Give the post to publish: node scripts/publish.mjs posts/<slug>.md');
if (!existsSync(path)) fail(`There is no ${path}. Nothing was sent.`);

const text = readFileSync(path, 'utf8');
const slug = basename(path, '.md');
const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? slug;
const body = text.replace(/^#\s+.+$/m, '').trim();

let response;
try {
  response = await fetch(`${sink}/publish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ slug, title, body }),
  });
} catch (error) {
  fail(`Couldn't reach the sink at ${sink}: ${error.cause?.code ?? error.message}`);
}
if (!response.ok) fail(`The sink refused the post: HTTP ${response.status}.`);
const answer = await response.json().catch(() => ({}));
const url = typeof answer.url === 'string' ? answer.url : `${sink}/publish`;

if (process.env.DASHAGENT_RECORDS_OUT) {
  const line = { collection: 'posts', op: 'upsert', fields: { slug, status: 'published', url } };
  appendFileSync(process.env.DASHAGENT_RECORDS_OUT, `${JSON.stringify(line)}\n`);
}
console.log(`Published "${title}" at ${url}.`);
