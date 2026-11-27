import type { AgentInfo, ModelsState } from '@dashagent/types';
import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage, listen, useDataMode } from '@/lib/data';

/**
 * The models state (M6b: roles with their automatic pick and yours, paid fallback, 80% nudges, moves and limits), read
 * with `models.get` and again on every `models.changed`. It follows the development data switch itself, because the
 * top bar's waiting list lives outside a page's data scope.
 */
export function useModels() {
  const mode = useDataMode();
  const [models, setModels] = useState<ModelsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    let seq = 0;
    const read = () => {
      const mine = ++seq;
      call('models.get', {}).then(
        (next) => {
          if (!live || mine !== seq) return;
          setModels(next);
          setError(null);
        },
        (cause: unknown) => live && mine === seq && setError(errorMessage(cause)),
      );
    };
    setModels(null);
    setError(null);
    const stop = listen((event) => {
      if (event.name === 'models.changed') read();
    });
    read();
    return () => {
      live = false;
      stop();
    };
  }, [mode, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { models, error, retry, setModels };
}

/** Every agent the app knows, kept current by `agents.changed`. Null until the first list arrives. */
export function useAgentList(): AgentInfo[] | null {
  const mode = useDataMode();
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  useEffect(() => {
    let live = true;
    const stop = listen((event) => {
      if (event.name === 'agents.changed') setAgents(event.payload);
    });
    call('agents.list', {}).then(
      (list) => live && setAgents(list),
      () => live && setAgents([]),
    );
    return () => {
      live = false;
      stop();
    };
  }, [mode]);
  return agents;
}
