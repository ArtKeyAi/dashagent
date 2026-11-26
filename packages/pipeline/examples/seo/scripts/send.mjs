// Sends a backlink pitch: `node scripts/send.mjs <page url>`. It posts to the test sink at SINK_URL with SEND_TOKEN,
// which only this script gets, after its send gate, with pitches/<host>.md when there is one. Then it marks the
// backlink pitched in the `backlinks` collection through DASHAGENT_RECORDS_OUT.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const url = process.argv[2];
const sink = process.env.SINK_URL?.replace(/\/+$/, '');
const token = process.env.SEND_TOKEN;
if (!token) fail("SEND_TOKEN isn't set: only the send script gets it, after its gate is approved. Nothing was sent.");
if (!sink) fail("SINK_URL isn't set: set up the sink's address in the pipeline's keys. Nothing was sent.");
let host;
try {
  const parsed = new URL(url ?? '');
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('not http');
  host = parsed.hostname;
} catch {
  fail(`Give the backlink page to pitch, such as https://news.example.org/tips (got ${JSON.stringify(url ?? '')}).`);
}
const pitchFile = `pitches/${host}.md`;
const pitch = existsSync(pitchFile) ? readFileSync(pitchFile, 'utf8') : null;

let response;
try {
  response = await fetch(`${sink}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ url, pitch }),
  });
} catch (error) {
  fail(`Couldn't reach the sink at ${sink}: ${error.cause?.code ?? error.message}`);
}
if (!response.ok) fail(`The sink refused the pitch: HTTP ${response.status}.`);

if (process.env.DASHAGENT_RECORDS_OUT) {
  const line = { collection: 'backlinks', op: 'upsert', fields: { url, status: 'pitched' } };
  appendFileSync(process.env.DASHAGENT_RECORDS_OUT, `${JSON.stringify(line)}\n`);
}
console.log(`Sent the pitch for ${url}${pitch ? '' : ' (no pitch file, so a short default)'}.`);
