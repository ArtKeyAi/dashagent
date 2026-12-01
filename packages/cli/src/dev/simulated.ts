import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PREFERENCES_FILE, withParameterValues } from '@dashagent/suite';
import type { ChatItem, DashboardFrameEvent, EditJob, InputValues, Schedule, ScheduleTarget, SuiteChange } from '@dashagent/types';
import { DEV_SUITE_ID, newId } from './runs';

/**
 * What `dev` answers with short canned replies that say they're simulated, since no agent runs there: the chat,
 * parameter saves (the values are written to the scratch copy's `preferences.md`; no agent edits the instructions),
 * the suite's changes, and schedules (a proposal stays off, as in the app until you accept it).
 */

const CHAT_REPLY =
  "This is dashagent dev, so the chat is simulated and no agent read your message. In the app, the suite's agent answers here, with the suite's files, rules and tools.";

export function createSimulated({ folder, emit, pace }: { folder: string; emit: (event: DashboardFrameEvent) => void; pace: number }) {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (beats: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, beats * pace);
    timers.add(timer);
  };

  let chat: { busy: boolean; items: ChatItem[] } = { busy: false, items: [] };
  let changes: SuiteChange[] = [];
  let schedules: Schedule[] = [];
  let job: EditJob | null = null;

  const say = (item: ChatItem) => {
    chat = { ...chat, items: [...chat.items, item].slice(-200) };
    emit({ type: 'chat', item });
  };
  const putSchedule = (next: Schedule) => {
    schedules = schedules.some((item) => item.id === next.id) ? schedules.map((item) => (item.id === next.id ? next : item)) : [...schedules, next];
    emit({ type: 'changed', what: 'schedules' });
    return next;
  };
  const findSchedule = (scheduleId: string) => {
    const found = schedules.find((item) => item.id === scheduleId);
    if (!found) throw new Error("that schedule isn't one of this suite's.");
    return found;
  };

  return {
    job: () => job,
    chat: () => chat,
    chatSend(text: string): void {
      say({ type: 'user', id: newId(), text, at: Date.now() });
      chat = { ...chat, busy: true };
      emit({ type: 'chatBusy', busy: true });
      later(1, () => say({ type: 'agent', event: { type: 'text', delta: CHAT_REPLY }, at: Date.now() }));
      later(1.5, () => {
        say({ type: 'agent', event: { type: 'turnEnd', status: 'completed', error: null }, at: Date.now() });
        chat = { ...chat, busy: false };
        emit({ type: 'chatBusy', busy: false });
      });
    },

    /** Writes the values into the scratch copy's preferences.md, then plays a short edit job that changes nothing else. */
    saveParameters(values: InputValues): EditJob {
      if (job?.status === 'working') throw new Error('Another change to this suite is being made.');
      const file = join(folder, PREFERENCES_FILE);
      writeFileSync(file, withParameterValues(existsSync(file) ? readFileSync(file, 'utf8') : '', values), 'utf8');
      const started: EditJob = {
        id: newId(),
        suiteId: DEV_SUITE_ID,
        kind: 'parameters',
        status: 'working',
        request: 'Parameters',
        agentId: 'claude',
        tier: 'fast',
        progress: ['Saved the values to preferences.md. Simulated by dashagent dev: in the app, an agent updates the instructions to match.'],
        startedAt: Date.now(),
        endedAt: null,
        error: null,
        changeId: null,
        fellBack: false,
        usage: null,
      };
      job = started;
      emit({ type: 'changed', what: 'parameters' });
      emit({ type: 'job', job });
      later(2, () => {
        const change: SuiteChange = {
          id: newId(),
          kind: 'parameters',
          by: 'you',
          summary: 'Simulated: the parameter values were saved; no agent changed the instructions.',
          request: 'Parameters',
          files: [{ path: PREFERENCES_FILE, change: 'modified' }],
          at: Date.now(),
          agentId: null,
          tier: null,
          usage: null,
          undone: false,
          canUndo: true,
        };
        changes = [change, ...changes];
        job = { ...started, status: 'done', endedAt: Date.now(), changeId: change.id };
        emit({ type: 'job', job });
        emit({ type: 'changed', what: 'changes' });
      });
      return started;
    },

    changes: () => changes,
    undoChange(changeId: string | undefined): SuiteChange {
      const found = changes.find((change) => (changeId ? change.id === changeId : change.canUndo && !change.undone));
      if (!found || found.undone) throw new Error('There is no change to undo.');
      const undone = { ...found, undone: true, canUndo: false, summary: `${found.summary} (Undone in dev: the files stay as they are.)` };
      changes = changes.map((change) => (change.id === found.id ? undone : change));
      emit({ type: 'changed', what: 'changes' });
      return undone;
    },

    schedules: () => schedules,
    proposeSchedule({ title, target, cron, timezone }: { title?: string; target: ScheduleTarget; cron: string; timezone?: string }): Schedule {
      return putSchedule({
        id: newId(),
        suiteId: DEV_SUITE_ID,
        title: title ?? ('workflow' in target ? target.workflow : target.name),
        target,
        cron,
        timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        on: false,
        preApproved: false,
        preApprovalPaused: false,
        createdBy: 'dashboard',
        proposal: 'pending',
        createdAt: Date.now(),
        nextFireAt: null,
        lastFireAt: null,
        lastRunId: null,
        problem: 'Simulated by dashagent dev: schedules never fire here. In the app, you turn a proposal on.',
        events: [],
      });
    },
    pauseSchedule: (scheduleId: string) => putSchedule({ ...findSchedule(scheduleId), on: false, nextFireAt: null }),
    removeSchedule(scheduleId: string): void {
      findSchedule(scheduleId);
      schedules = schedules.filter((item) => item.id !== scheduleId);
      emit({ type: 'changed', what: 'schedules' });
    },

    dispose(): void {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
  };
}

export type Simulated = ReturnType<typeof createSimulated>;
