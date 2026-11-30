import type { DemoContext, Handler } from './backend';

/** Development only: Dashagent's own updates (M8, T3 fills it). */
export function updatesDemo(_context: DemoContext, _handlers: Record<string, Handler>): Record<string, Handler> {
  return {};
}
