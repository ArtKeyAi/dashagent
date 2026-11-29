import type { SuiteDefinition } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/data';
import { useEditor } from './context';

/**
 * What the SOP, Actions, Bundles and Capabilities sections edit (`suites.definition`), read again whenever the editor
 * reads the suite again (after a save, an undo or a chat edit kept).
 */
export function useDefinition(): { definition: SuiteDefinition | null; error: string | null; retry: () => void } {
  const { suite } = useEditor();
  const [state, setState] = useState<{ definition: SuiteDefinition | null; error: string | null }>({ definition: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    call('suites.definition', { suiteId: suite.id }).then(
      (definition) => live && setState({ definition, error: null }),
      (cause: unknown) => live && setState((current) => ({ definition: current.definition, error: errorMessage(cause) })),
    );
    return () => {
      live = false;
    };
  }, [suite, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
