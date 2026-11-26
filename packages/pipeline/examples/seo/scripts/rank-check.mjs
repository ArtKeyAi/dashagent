// Checks the day's (fake) search results: `node scripts/rank-check.mjs --day N`. Ranks come from fixtures/serp.json,
// where a keyword's rank on day N is base + moves[(N - 1) % moves.length], never below 1. Each keyword's rank is
// written to the `rankings` collection through the file DASHAGENT_RECORDS_OUT names. No network, no keys.
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const at = process.argv.indexOf('--day');
const dayText = at >= 0 ? process.argv[at + 1] : undefined;
const day = Number(dayText);
if (dayText === undefined || !Number.isInteger(day) || day < 1 || day > 3650) {
  fail(`Give the day as a whole number from 1: --day 1 (got ${dayText === undefined ? 'nothing' : JSON.stringify(dayText)}).`);
}
const out = process.env.DASHAGENT_RECORDS_OUT;
if (!out) fail("DASHAGENT_RECORDS_OUT isn't set: run this script from the app, which names the file for the rankings.");

const serp = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/serp.json', import.meta.url)), 'utf8'));
const lines = serp.keywords.map(({ keyword, base, moves }) => {
  const rank = Math.max(1, base + moves[(day - 1) % moves.length]);
  console.log(`${keyword}: ${rank}`);
  return `${JSON.stringify({ collection: 'rankings', op: 'upsert', fields: { keyword, rank, day } })}\n`;
});
appendFileSync(out, lines.join(''));
console.log(`Ranked ${lines.length} keywords for day ${day}.`);
