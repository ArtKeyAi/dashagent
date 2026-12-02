import { DashboardFrameEvent, type EditJob } from '@halfdesk/types';
import { FrameMessage, PROTOCOL_VERSION, type FrameKey, type FrameView, type HelloMessage, type HostMessage } from '@halfdesk/dashboard/protocol';

/**
 * The host's side of the frame wire (`@halfdesk/dashboard/protocol`): the hello that carries the port, what a frame
 * may send, and which of its keys reach the app. The renderer only carries messages; the orchestrator checks calls.
 */

export type { HostMessage };

/**
 * The hello that carries a frame's port: the suite's edit job, the suggestion whose draft it runs (M6b), if any,
 * (M8b) whether the suite is in developer mode, so the frame sends its console too, and where the user was in the
 * frame it replaces, so it opens there.
 */
export function hello(job: EditJob | null, draft: HelloMessage['draft'] = null, dev = false, view?: FrameView): HelloMessage {
  return { type: 'hello', version: PROTOCOL_VERSION, job, draft: draft ?? null, ...(dev ? { dev: true } : {}), ...(view ? { view } : {}) };
}

/** A message from a frame's port, or null for anything that isn't exactly one of the protocol's shapes. */
export function parseFrameMessage(raw: unknown): FrameMessage | null {
  const parsed = FrameMessage.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * The app shortcut a frame key stands for, re-dispatched on the window so the app's own handlers run: Escape (closes
 * the dashboard's side panel; it never leaves the dashboard), E (the request box), F (Full window), A (Approvals),
 * H (History), C (Chat), P (Edit the suite), `?` and Ctrl/⌘+/ (the keyboard shortcuts), Ctrl/⌘+1–6 (pages; 6 is
 * Context, M6c), Ctrl/⌘+comma (Settings), Ctrl/⌘+B (the sidebar rail) and Ctrl/⌘+J (the Agents panel). Other protocol
 * keys are ignored here.
 */
export function keyEventFor(key: FrameKey, mac: boolean): KeyboardEventInit | null {
  if (!key.startsWith('Mod+')) return { key };
  const pressed = /^Mod\+([1-6,bj/])$/.exec(key)?.[1];
  if (!pressed) return null;
  return { key: pressed, ctrlKey: !mac, metaKey: mac };
}

/** A `dashboards.frame` event, when it belongs to this frame's suite. */
export function frameEventFor(suiteId: string, payload: { suiteId: string; event: unknown }): DashboardFrameEvent | null {
  if (payload.suiteId !== suiteId) return null;
  const parsed = DashboardFrameEvent.safeParse(payload.event);
  return parsed.success ? parsed.data : null;
}
