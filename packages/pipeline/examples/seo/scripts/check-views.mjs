// Checks each published post's views: `node scripts/check-views.mjs`. Reads the posts from the file
// DASHAGENT_RECORDS_IN names, asks the fake sink at SINK_URL for each published one's views (`GET /stats`, which is
// public: no token), and records them on the post through DASHAGENT_RECORDS_OUT, so the post's history keeps every
// count. Measured, not recorded: run it on a schedule. No gate, no reserved key.
import { appendFileSync, readFileSync } from 'node:fs';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const sink = process.env.SINK_URL?.replace(/\/+$/, '');
const input = process.env.DASHAGENT_RECORDS_IN;
const out = process.env.DASHAGENT_RECORDS_OUT;
if (!sink) fail("SINK_URL isn't set: set up the sink's address in the pipeline's keys. Nothing was checked.");
if (!input || !out) fail("DASHAGENT_RECORDS_IN or DASHAGENT_RECORDS_OUT isn't set: run this script from the app, which names the records files.");

const posts = (JSON.parse(readFileSync(input, 'utf8')).posts ?? []).filter((post) => post.status === 'published' && typeof post.slug === 'string');
if (posts.length === 0) {
  console.log('No published posts to check.');
  process.exit(0);
}

const lines = [];
for (const post of posts) {
  let response;
  try {
    response = await fetch(`${sink}/stats?post=${encodeURIComponent(post.slug)}`);
  } catch (error) {
    fail(`Couldn't reach the sink at ${sink}: ${error.cause?.code ?? error.message}`);
  }
  if (!response.ok) fail(`The sink refused the stats of ${post.slug}: HTTP ${response.status}.`);
  const { views } = await response.json().catch(() => ({}));
  if (!Number.isInteger(views) || views < 0) fail(`The sink gave no view count for ${post.slug}.`);
  console.log(`${post.slug}: ${views}`);
  lines.push(`${JSON.stringify({ collection: 'posts', op: 'upsert', id: post.slug, fields: { views } })}\n`);
}
appendFileSync(out, lines.join(''));
console.log(`Checked the views of ${posts.length} ${posts.length === 1 ? 'post' : 'posts'}.`);
