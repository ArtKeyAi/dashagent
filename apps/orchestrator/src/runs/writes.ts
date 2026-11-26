import { noteAppWrite } from '../pipelines/edit/app-writes';
import { snapshotTurn } from '../pipelines/edit/sweep';

/**
 * A run's own writes to the pipeline folder (M6), noted so the chat's after-turn sweep doesn't take them for the chat
 * agent's. A session or a script notes the definition files that changed while it worked; agents' edit tools are also
 * noted as they finish (`noteEdits`), for a step still working when a chat turn ends.
 */

/**
 * Reads the folder's definition files now; the returned function notes the ones that changed since. Bookkeeping only:
 * a file it can't read (locked, or gone mid-read) means nothing is noted, never a failed step.
 */
export function watchWrites(pipelineId: string, folder: string): () => void {
  const blobs = () => {
    try {
      return new Map([...snapshotTurn(pipelineId, folder).files].map(([path, file]) => [path, file.blob]));
    } catch {
      return null;
    }
  };
  const before = blobs();
  return () => {
    const after = before && blobs();
    if (!before || !after) return;
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path));
    if (changed.length > 0) noteAppWrite(pipelineId, changed);
  };
}
