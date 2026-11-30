import type { DemoContext, Handler } from './backend';

/** Development only: the marketplace (M8, T4b fills it with synthetic suites and a worst case). */
export function marketDemo(_context: DemoContext, _handlers: Record<string, Handler>): Record<string, Handler> {
  return {};
}
