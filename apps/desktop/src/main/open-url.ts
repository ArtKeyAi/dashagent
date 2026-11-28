import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, shell } from 'electron';
import { isTestInstance } from './identity';

/**
 * Opens an MCP sign-in page in the system browser (`mcp.openUrl` from the orchestrator). Only https, or http on the
 * loopback address (a local server's own sign-in). A test instance records the URL instead of opening a browser, as
 * it records toasts, so a done-check never pops the user's browser on a fake server.
 */
export function openSignInUrl(url: string): void {
  if (!allowed(url)) return;
  if (isTestInstance()) {
    appendFileSync(join(app.getPath('userData'), 'test-open-urls.jsonl'), `${JSON.stringify({ url, at: Date.now() })}\n`);
    return;
  }
  void shell.openExternal(url);
}

export function allowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') return true;
    return parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  } catch {
    return false;
  }
}
