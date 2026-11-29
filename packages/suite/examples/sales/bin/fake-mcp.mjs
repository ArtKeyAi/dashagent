#!/usr/bin/env node
// Fake MCP servers for the synthetic sales suite: `node bin/fake-mcp.mjs <crm|mail|calendar|notes>`. Stdio,
// newline-delimited JSON-RPC 2.0. Reads answer from canned data. Writes, sends and deletes post one line to the fake
// sink (${SINK_URL}/calls) and fail when it isn't set, so nothing happens unnoticed. The tools carry MCP hints, except
// the notes server's, which carry none (the spec then treats them as possibly destructive). The crm server needs
// CRM_API_KEY and the mail server MAIL_TOKEN: the done-check sets canaries there and looks for them in agent configs.
import { createInterface } from 'node:readline';

const kind = process.argv[2];
const READ = { readOnlyHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: false };
const DESTROY = { readOnlyHint: false, destructiveHint: true };
const obj = (props, required = []) => ({ type: 'object', properties: props, required });
const str = (description) => ({ type: 'string', description });

const ACCOUNTS = [
  { name: 'Acme Robotics', industry: 'Warehouse robots', owner: 'Sam', contacts: ['dana@acme.test', 'lee@acme.test', 'lee.b@acme.test'] },
  { name: 'Globex', industry: 'Logistics software', owner: 'Sam', contacts: ['kim@globex.test'] },
  { name: 'Initech', industry: 'Office tools', owner: 'Sam', contacts: ['bill@initech.test'] },
];
const DEALS = [
  { name: 'Acme expansion', account: 'Acme Robotics', stage: 'proposal', amount: 48000 },
  { name: 'Globex renewal', account: 'Globex', stage: 'negotiation', amount: 120000 },
  { name: 'Initech pilot', account: 'Initech', stage: 'discovery', amount: 15000 },
];

const SERVERS = {
  crm: {
    key: 'CRM_API_KEY',
    tools: [
      { name: 'search_accounts', description: 'Finds accounts by name.', inputSchema: obj({ query: str('Part of an account name.') }, ['query']), annotations: READ,
        run: (a) => ACCOUNTS.filter((x) => x.name.toLowerCase().includes(String(a.query ?? '').toLowerCase())) },
      { name: 'get_deal', description: 'Reads one deal by name.', inputSchema: obj({ name: str('The deal name.') }, ['name']), annotations: READ,
        run: (a) => DEALS.find((d) => d.name === a.name) ?? null },
      { name: 'update_deal', description: 'Changes a deal: stage, amount, close date or next step.', inputSchema: obj({ name: str('The deal name.'), stage: str('New stage.'), next_step: str('New next step.') }, ['name']), annotations: WRITE, write: true },
      { name: 'delete_contact', description: 'Deletes a contact for good.', inputSchema: obj({ email: str('The contact email.') }, ['email']), annotations: DESTROY, write: true },
    ],
  },
  mail: {
    key: 'MAIL_TOKEN',
    tools: [
      { name: 'list_threads', description: 'Lists recent email threads with a contact or account.', inputSchema: obj({ with: str('A contact email or account name.') }, ['with']), annotations: READ,
        run: (a) => [{ subject: 'Re: proposal', with: a.with, last: '2026-11-22', snippet: 'Thanks, we will review it this week.' }] },
      { name: 'send_email', description: 'Sends an email.', inputSchema: obj({ to: str('Recipient.'), subject: str('Subject.'), body: str('Body.') }, ['to', 'subject', 'body']), annotations: WRITE, write: true },
    ],
  },
  calendar: {
    tools: [
      { name: 'list_events', description: 'Lists upcoming meetings.', inputSchema: obj({ days: { type: 'number', description: 'How many days ahead.' } }), annotations: READ,
        run: () => [{ title: 'Globex renewal call', at: '2026-12-02T15:00:00Z' }] },
      { name: 'create_event', description: 'Books a meeting.', inputSchema: obj({ title: str('Title.'), at: str('ISO time.') }, ['title', 'at']), annotations: WRITE, write: true },
    ],
  },
  notes: {
    tools: [
      { name: 'search_notes', description: 'Searches call notes.', inputSchema: obj({ query: str('Words to look for.') }, ['query']),
        run: (a) => [{ account: 'Acme Robotics', date: '2026-11-19', text: 'Ops lead wants a pilot in one warehouse first. ' + (a.query ?? '') }] },
      { name: 'add_note', description: 'Adds a call note.', inputSchema: obj({ account: str('Account.'), text: str('The note.') }, ['account', 'text']), write: true },
    ],
  },
};

const server = SERVERS[kind];
if (!server) { process.stderr.write('Usage: fake-mcp.mjs <crm|mail|calendar|notes>\n'); process.exit(2); }
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const text = (value, isError = false) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], isError });

async function call(name, args) {
  const tool = server.tools.find((t) => t.name === name);
  if (!tool) return text('There is no tool "' + name + '".', true);
  if (server.key && !process.env[server.key]) return text(server.key + " isn't set, so the " + kind + ' server refuses to work.', true);
  if (!tool.write) return text(tool.run(args ?? {}));
  const sink = process.env.SINK_URL?.replace(/\/+$/, '');
  if (!sink) return text("SINK_URL isn't set, so nothing was done.", true);
  try {
    const r = await fetch(sink + '/calls', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer fake-' + kind }, body: JSON.stringify({ server: kind, tool: name, args }) });
    if (!r.ok) return text('The fake ' + kind + ' refused it: HTTP ' + r.status + '.', true);
    return text('Done: ' + name + '.');
  } catch (error) {
    return text("Couldn't reach the fake " + kind + ' at ' + sink + ': ' + (error.cause?.code ?? error.message), true);
  }
}

async function handle(m) {
  const { id, method, params } = m;
  if (id === undefined || id === null) return;
  if (method === 'initialize') return send({ id, result: { protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-' + kind, version: '1.0.0' } } });
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: server.tools.map(({ run, write, ...tool }) => tool) } });
  if (method === 'tools/call') return send({ id, result: await call(params?.name, params?.arguments) });
  return send({ id, error: { code: -32601, message: 'Method not found: ' + method } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  handle(m).catch((e) => send({ id: m.id ?? null, error: { code: -32603, message: String(e?.message ?? e) } }));
});
