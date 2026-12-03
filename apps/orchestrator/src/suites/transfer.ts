import { randomUUID } from 'node:crypto';
import type { FilesAsk, ImportedFile, SuiteId } from '@halfdesk/types';
import type { Emit, HandlerGroup } from '../handlers';

/** As long as the chat's other tools wait on the user (an import, an edit job): the dialog may stay up after. */
const ANSWER_MS = 100_000;

type Answer = { imported: ImportedFile[] | null; exported: string | null };
type Waiting = { resolve: (answer: Answer | null) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
type Ask = FilesAsk extends infer A ? (A extends FilesAsk ? Omit<A, 'requestId'> : never) : never;

/**
 * Files from outside a suite, for the chat (2026-12-03). Only main shows the Open and Save dialogs, so this asks it
 * with a `files.ask` event and waits for its `system.filesDone`, as the suite's shortcut does. The user picks every
 * location in the dialog; when they take longer than the tool waits, it says so and main still finishes.
 */
export function createTransferService(deps: {
  emit: Emit;
  /** Throws when the suite isn't in the app (`suites.get`'s own message). */
  check: (suiteId: SuiteId) => Promise<unknown>;
  answerMs?: number;
}): HandlerGroup<'suites.importFiles' | 'suites.exportFile' | 'system.filesDone'> {
  const waiting = new Map<string, Waiting>();

  /** Main's answer, or null when the dialog is still up as the wait ends. */
  async function ask(request: Ask): Promise<Answer | null> {
    await deps.check(request.suiteId);
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(requestId);
        resolve(null);
      }, deps.answerMs ?? ANSWER_MS);
      waiting.set(requestId, { resolve, reject, timer });
      deps.emit({ name: 'files.ask', payload: { ...request, requestId } as FilesAsk });
    });
  }

  return {
    'suites.importFiles': async ({ suiteId, accept, multiple, title }) => {
      const answer = await ask({ kind: 'import', suiteId, accept, multiple, title });
      if (!answer) return { status: 'waiting', files: [] };
      const files = answer.imported ?? [];
      return { status: files.length > 0 ? 'imported' : 'cancelled', files };
    },
    'suites.exportFile': async ({ suiteId, name, text, from }) => {
      if ((text === undefined) === (from === undefined)) throw new Error('Give text or from (a file of the suite folder), not both.');
      const answer = await ask({ kind: 'export', suiteId, name, text, from });
      if (!answer) return { status: 'waiting', path: null };
      return answer.exported ? { status: 'exported', path: answer.exported } : { status: 'cancelled', path: null };
    },
    'system.filesDone': ({ requestId, error, imported, exported }) => {
      const entry = waiting.get(requestId);
      if (!entry) return {};
      waiting.delete(requestId);
      clearTimeout(entry.timer);
      if (error) entry.reject(new Error(error));
      else entry.resolve({ imported, exported });
      return {};
    },
  };
}
