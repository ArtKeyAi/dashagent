// Scores every open lead: `node scripts/score-leads.mjs`, the quick action score-leads. The app names two files in the
// environment: DASHAGENT_RECORDS_IN (JSON: the rows of each collection) and DASHAGENT_RECORDS_OUT (JSONL: the changes
// this script makes, one per line). No network and no keys: it only does arithmetic on the rows.
import { appendFileSync, readFileSync } from 'node:fs';

const input = process.env.DASHAGENT_RECORDS_IN;
const out = process.env.DASHAGENT_RECORDS_OUT;
if (!input || !out) {
  console.error("DASHAGENT_RECORDS_IN or DASHAGENT_RECORDS_OUT isn't set: run this from the app, or with \"npx dashagent run score-leads\".");
  process.exit(1);
}

/** How far along each stage is, out of 70; the deal value adds up to 30 more. */
const STAGE = { new: 20, qualified: 45, contacted: 60, won: 70, lost: 0 };

const leads = JSON.parse(readFileSync(input, 'utf8')).leads ?? [];
const open = leads.filter((lead) => lead.stage !== 'won' && lead.stage !== 'lost');
const lines = open.map((lead) => {
  const value = typeof lead.value === 'number' && lead.value > 0 ? lead.value : 0;
  const score = Math.min(100, (STAGE[lead.stage] ?? STAGE.new) + Math.min(30, Math.round(value / 1000)));
  return `${JSON.stringify({ collection: 'leads', op: 'upsert', id: lead.id, fields: { score } })}\n`;
});
appendFileSync(out, lines.join(''));
console.log(`RESULT: Scored ${open.length} open ${open.length === 1 ? 'lead' : 'leads'}.`);
