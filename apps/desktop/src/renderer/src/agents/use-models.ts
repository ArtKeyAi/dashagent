import type { AgentInfo, ModelsState } from '@dashagent/types';
import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage, listen, useDataMode } from '@/lib/data';
import { learnAgents, learnProviders } from '@/providers/names';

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

/**
 * Every agent the app knows, kept current by `agents.changed`. Null until the first list arrives. The model providers'
 * names are read alongside (M6f), so their models read "GLM-5 on OpenRouter" wherever a pick shows.
 */
export function useAgentList(): AgentInfo[] | null {
  const mode = useDataMode();
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  useEffect(() => {
    let live = true;
    const seen = (list: AgentInfo[]) => {
      learnAgents(list);
      setAgents(list);
    };
    const stop = listen((event) => {
      if (event.name === 'agents.changed') seen(event.payload);
      if (event.name === 'providers.changed') learnProviders(event.payload.providers);
    });
    const names = call('providers.list', {}).then(
      (state) => learnProviders(state.providers),
      () => {},
    );
    call('agents.list', {}).then(
      (list) => names.then(() => live && seen(list)),
      () => live && setAgents([]),
    );
    return () => {
      live = false;
      stop();
    };
  }, [mode]);
  return agents;
}
