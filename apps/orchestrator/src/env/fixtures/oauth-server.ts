import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A fake MCP server that needs an OAuth sign-in, for tests: protected-resource and authorization-server metadata,
 * dynamic client registration, an authorization endpoint that approves at once (or denies when the URL carries
 * `deny=1`), a token endpoint that checks PKCE and refreshes, and `/mcp`, which answers 401 without a valid bearer.
 * Node `http` only, on 127.0.0.1 and a free port.
 */
export interface FakeOAuthOptions {
  /** Access-token lifetime in seconds (default 3600). */
  accessTtl?: number;
  /** False leaves out the registration endpoint, like a server that needs a pre-registered client. */
  registration?: boolean;
  /** The clock expiry is checked against, so tests can move time instead of waiting. */
  now?: () => number;
}

export interface FakeOAuthServer {
  /** The MCP endpoint, `http://127.0.0.1:<port>/mcp`. */
  mcpUrl: string;
  origin: string;
  /** Forgets every refresh token, as if the user revoked the app. */
  revokeRefreshTokens(): void;
  close(): Promise<void>;
}

interface Grant {
  clientId: string;
  redirectUri: string;
  challenge: string;
}

const token = () => randomBytes(24).toString('base64url');

async function body(req: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text;
}

function json(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(value));
}

export async function startOAuthServer({ accessTtl = 3600, registration = true, now = Date.now }: FakeOAuthOptions = {}): Promise<FakeOAuthServer> {
  const clients = new Map<string, string[]>();
  const codes = new Map<string, Grant>();
  const access = new Map<string, number>();
  const refresh = new Map<string, string>();
  let origin = '';

  const issue = (clientId: string) => {
    const pair = { access_token: token(), refresh_token: token() };
    access.set(pair.access_token, now() + accessTtl * 1000);
    refresh.set(pair.refresh_token, clientId);
    return { ...pair, token_type: 'Bearer', expires_in: accessTtl, scope: 'mcp' };
  };

  const resourceMetadata = () => ({ resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ['mcp'], bearer_methods_supported: ['header'] });

  async function handleToken(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const form = new URLSearchParams(await body(req));
    const clientId = form.get('client_id') ?? '';
    if (form.get('grant_type') === 'authorization_code') {
      const grant = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      const verifier = form.get('code_verifier') ?? '';
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      if (!grant || grant.clientId !== clientId || grant.redirectUri !== form.get('redirect_uri') || grant.challenge !== challenge) {
        return json(res, 400, { error: 'invalid_grant' });
      }
      return json(res, 200, issue(clientId));
    }
    if (form.get('grant_type') === 'refresh_token') {
      const owner = refresh.get(form.get('refresh_token') ?? '');
      if (owner === undefined || owner !== clientId) return json(res, 400, { error: 'invalid_grant' });
      refresh.delete(form.get('refresh_token') ?? '');
      return json(res, 200, issue(clientId));
    }
    json(res, 400, { error: 'unsupported_grant_type' });
  }

  function handleAuthorize(url: URL, res: ServerResponse): void {
    const query = url.searchParams;
    const clientId = query.get('client_id') ?? '';
    const redirectUri = query.get('redirect_uri') ?? '';
    if (!clients.get(clientId)?.includes(redirectUri) || query.get('code_challenge_method') !== 'S256') {
      return json(res, 400, { error: 'invalid_request' });
    }
    const target = new URL(redirectUri);
    if (query.get('state')) target.searchParams.set('state', query.get('state') ?? '');
    if (query.get('deny') === '1') {
      target.searchParams.set('error', 'access_denied');
    } else {
      const code = token();
      codes.set(code, { clientId, redirectUri, challenge: query.get('code_challenge') ?? '' });
      target.searchParams.set('code', code);
    }
    res.writeHead(302, { Location: target.href });
    res.end();
  }

  async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const expiresAt = access.get(bearer);
    if (expiresAt === undefined || expiresAt <= now()) {
      res.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
      return void res.end();
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      return void res.end();
    }
    const message = JSON.parse(await body(req)) as { id?: number; method: string; params?: { protocolVersion?: string } };
    if (message.id === undefined) {
      res.writeHead(202);
      return void res.end();
    }
    const result =
      message.method === 'initialize'
        ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-oauth', version: '1.0.0' } }
        : message.method === 'tools/list'
          ? { tools: [{ name: 'echo', description: 'Says it back', inputSchema: { type: 'object' } }] }
          : undefined;
    if (!result) return json(res, 200, { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
    json(res, 200, { jsonrpc: '2.0', id: message.id, result });
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin);
    const route = `${req.method} ${url.pathname}`;
    const handle = async () => {
      if (url.pathname === '/mcp') return handleMcp(req, res);
      if (route === 'GET /.well-known/oauth-protected-resource/mcp' || route === 'GET /.well-known/oauth-protected-resource') {
        return json(res, 200, resourceMetadata());
      }
      if (route === 'GET /.well-known/oauth-authorization-server') {
        return json(res, 200, {
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          ...(registration ? { registration_endpoint: `${origin}/register` } : {}),
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        });
      }
      if (route === 'POST /register' && registration) {
        const metadata = JSON.parse(await body(req)) as { redirect_uris?: string[] };
        if (!Array.isArray(metadata.redirect_uris) || metadata.redirect_uris.length === 0) return json(res, 400, { error: 'invalid_redirect_uri' });
        const clientId = `client-${clients.size + 1}`;
        clients.set(clientId, metadata.redirect_uris);
        return json(res, 201, { ...metadata, client_id: clientId, client_id_issued_at: Math.floor(now() / 1000), token_endpoint_auth_method: 'none' });
      }
      if (route === 'GET /authorize') return handleAuthorize(url, res);
      if (route === 'POST /token') return handleToken(req, res);
      json(res, 404, { error: 'not_found' });
    };
    handle().catch(() => json(res, 500, { error: 'server_error' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    mcpUrl: `${origin}/mcp`,
    origin,
    revokeRefreshTokens: () => refresh.clear(),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
