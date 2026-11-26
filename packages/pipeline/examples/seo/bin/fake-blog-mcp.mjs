// A fake blog's MCP server for the SEO test pipeline: stdio, newline-delimited JSON-RPC 2.0, one tool `create_post`
// that posts to the test sink at SINK_URL with BLOG_TOKEN. The pipeline reserves this server for the publisher, so
// only its sessions get it, after its publish gate. Nothing but protocol messages goes to stdout.
import { createInterface } from 'node:readline';

const TOOL = {
  name: 'create_post',
  description: 'Publishes a post on the blog (a test sink). Returns the post address.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'The post title.' },
      body: { type: 'string', description: 'The post text, in Markdown.' },
    },
    required: ['title', 'body'],
  },
};

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const text = (value, isError = false) => ({ content: [{ type: 'text', text: value }], isError });

async function createPost(args) {
  const sink = process.env.SINK_URL?.replace(/\/+$/, '');
  const token = process.env.BLOG_TOKEN;
  if (!token) return text("BLOG_TOKEN isn't set, so nothing was published.", true);
  if (!sink) return text("SINK_URL isn't set, so nothing was published.", true);
  if (typeof args?.title !== 'string' || typeof args?.body !== 'string') return text('create_post needs a title and a body, both text.', true);
  try {
    const response = await fetch(`${sink}/posts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: args.title, body: args.body }),
    });
    if (!response.ok) return text(`The blog refused the post: HTTP ${response.status}.`, true);
    const answer = await response.json().catch(() => ({}));
    return text(`Published "${args.title}" at ${answer.url ?? `${sink}/posts`}.`);
  } catch (error) {
    return text(`Couldn't reach the blog at ${sink}: ${error.cause?.code ?? error.message}`, true);
  }
}

async function handle(message) {
  const { id, method, params } = message;
  // A notification, such as notifications/initialized: no answer.
  if (id === undefined || id === null) return;
  switch (method) {
    case 'initialize':
      return send({
        id,
        result: {
          protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'fake-blog', version: '1.0.0' },
        },
      });
    case 'ping':
      return send({ id, result: {} });
    case 'tools/list':
      return send({ id, result: { tools: [TOOL] } });
    case 'tools/call':
      if (params?.name !== TOOL.name) return send({ id, result: text(`There is no tool "${params?.name}".`, true) });
      return send({ id, result: await createPost(params.arguments) });
    default:
      return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    send({ id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  handle(message).catch((error) => send({ id: message.id ?? null, error: { code: -32603, message: String(error?.message ?? error) } }));
});
