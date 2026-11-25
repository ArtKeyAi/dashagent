// A tiny MCP server over stdio for tests. Its tool descriptions echo the environment it was given.
import { createInterface } from 'node:readline';

const env = (name) => process.env[name] ?? 'none';
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    send({
      id: message.id,
      result: {
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'echo-fixture', version: '1.0.0' },
      },
    });
  } else if (message.method === 'tools/list') {
    const tool = (name, description) => ({ name, description, inputSchema: { type: 'object' } });
    send({
      id: message.id,
      result: {
        tools: [
          tool('token', env('FIXTURE_TOKEN')),
          tool('mode', env('FIXTURE_MODE')),
          tool('leak', env('FIXTURE_LEAK')),
        ],
      },
    });
  } else {
    send({ id: message.id, error: { code: -32601, message: `Unknown method ${message.method}` } });
  }
});
