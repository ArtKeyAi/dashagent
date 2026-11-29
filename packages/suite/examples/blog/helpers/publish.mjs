#!/usr/bin/env node
// Publishes a post to the fake sink: POST ${SINK_URL}/posts with PUBLISH_TOKEN. Usage: publish.mjs <slug> --status <draft|published>
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [slug, , status = 'draft'] = process.argv.slice(2);
const dir = join('posts', slug ?? '');
const sink = process.env.SINK_URL?.replace(/\/+$/, '');
const token = process.env.PUBLISH_TOKEN;
if (!slug || !existsSync(join(dir, 'post.md'))) { console.log('RESULT: failed - no post.md for ' + slug); process.exit(1); }
if (!sink || !token) { console.log("RESULT: failed - SINK_URL or PUBLISH_TOKEN isn't set, so nothing was published"); process.exit(1); }
const meta = existsSync(join(dir, 'meta.json')) ? JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8').replace(/^\uFEFF/, '')) : {};
const response = await fetch(sink + '/posts', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ slug, status, title: meta.title ?? slug, body: readFileSync(join(dir, 'post.md'), 'utf8') }) });
if (!response.ok) { console.log('RESULT: failed - the blog refused it: HTTP ' + response.status); process.exit(1); }
const url = sink + '/posts/' + slug;
writeFileSync(join(dir, 'publish.json'), JSON.stringify({ slug, status, url, at: new Date().toISOString() }, null, 1));
if (process.env.DASHAGENT_OUTPUT) writeFileSync(process.env.DASHAGENT_OUTPUT, JSON.stringify({ slug, status, url }));
if (process.env.DASHAGENT_RECORDS_OUT) writeFileSync(process.env.DASHAGENT_RECORDS_OUT, JSON.stringify({ collection: 'posts', op: 'upsert', id: slug, fields: { status: status === 'published' ? 'published' : 'ready', url } }) + '\n');
console.log('RESULT: ok - ' + (status === 'published' ? 'published' : 'saved as a draft') + ' at ' + url);
