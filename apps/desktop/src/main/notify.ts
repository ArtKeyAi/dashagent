import type { AttentionItem, AttentionKind, PipelineId } from '@dashagent/types';
import { Notification } from 'electron';
import { notificationTitle } from './identity';

const titles: Record<AttentionKind, string> = {
  gate: 'Waiting for your approval',
  request: 'A step needs your answer',
  safety: 'Safety settings changed',
  proposal: 'A schedule needs you',
  fireFailed: "A schedule couldn't start",
  review: 'Review a chat edit',
};

/**
 * OS notifications for what waits for you: one per item, and only while the window is closed, hidden or unfocused.
 * Every id is remembered once seen, so an item that arrived while you were looking never notifies later.
 */
export function createNotifier(options: { isWindowActive: () => boolean; open: (pipelineId?: PipelineId) => void }) {
  const seen = new Set<string>();
  let notice: Notification | null = null;
  /**
   * Kept until clicked or resolved: a collected Notification loses its click handler. Windows can report `close` while
   * the toast stays in the notification center, so `close` isn't taken as a dismissal.
   */
  const shown = new Map<string, Notification>();

  function show(item: AttentionItem): void {
    const notification = new Notification({ title: notificationTitle(titles[item.kind]), body: `${item.pipelineName} · ${item.title}` });
    notification.on('click', () => {
      shown.delete(item.id);
      options.open(item.pipelineId);
    });
    shown.set(item.id, notification);
    notification.show();
  }

  return {
    /** Takes the whole waiting list. `notify: false` (a list read at start) only marks its items as seen. */
    update(items: readonly AttentionItem[], notify: boolean): void {
      const ids = new Set(items.map((item) => item.id));
      // Resolved elsewhere: closing also clears the toast from the notification center.
      for (const [id, notification] of shown) {
        if (ids.has(id)) continue;
        notification.close();
        shown.delete(id);
      }
      const fresh = items.filter((item) => !seen.has(item.id));
      seen.clear();
      for (const id of ids) seen.add(id);
      if (!notify || fresh.length === 0 || options.isWindowActive() || !Notification.isSupported()) return;
      for (const item of fresh) show(item);
    },
    /** The one-time notice on the first close. Clicking it opens the window again. */
    showTrayNotice(): void {
      if (!Notification.isSupported()) return;
      notice = new Notification({
        title: notificationTitle('Dashagent keeps running in the tray'),
        body: 'Your schedules still run. To quit, use Quit Dashagent in the tray menu.',
      });
      notice.on('click', () => {
        notice = null;
        options.open();
      });
      notice.show();
    },
    /** On quit: a toast left behind would outlive the app. */
    closeAll(): void {
      for (const notification of shown.values()) notification.close();
      shown.clear();
      notice?.close();
      notice = null;
    },
  };
}

export type Notifier = ReturnType<typeof createNotifier>;
