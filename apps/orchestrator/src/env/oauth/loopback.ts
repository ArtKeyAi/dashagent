import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Loopback {
  /** `http://127.0.0.1:<port>/callback`. */
  redirectUrl: string;
  /** Stops listening and drops open connections. Safe to call twice. */
  close(): void;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The tiny page the browser shows when it comes back. No external assets. */
export function page(message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Dashagent</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif}p{margin:0 24px;max-width:36em}</style></head><body><p>${escape(message)}</p></body></html>`;
}

/**
 * Listens on 127.0.0.1 (a free port) for the authorization server's redirect to `/callback`. The first request whose
 * `state` matches is handed to `onCallback`, whose message is shown to the browser; then the listener closes. A wrong
 * `state` gets a 400 and the listener keeps waiting.
 */
export async function openLoopback(state: string, onCallback: (query: URLSearchParams) => Promise<string>): Promise<Loopback> {
  let used = false;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const send = (status: number, message: string, then?: () => void) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
      res.end(page(message), then);
    };
    if (used || req.method !== 'GET' || url.pathname !== '/callback') return send(404, 'Not found.');
    if (url.searchParams.get('state') !== state) return send(400, "This sign-in link doesn't match. Start the sign-in again from Dashagent.");
    used = true;
    void onCallback(url.searchParams)
      .catch(() => "The sign-in didn't finish. Try again from Dashagent.")
      .then((message) => send(200, message, close));
  });
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { redirectUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`, close };
}
