import type { InputValues, PipelineSetup, RequirementItem } from '@dashagent/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';
import { useOnWindowFocus } from '@/lib/use-hotkey';

export interface SetupChange {
  values?: InputValues;
  keys?: Record<string, string | null>;
  mcp?: Record<string, string | null>;
  skip?: string[];
}

/**
 * What a pipeline needs before a run, and its setup, as the orchestrator says. Rows change only from its answer:
 * after every fix, on `mcp.changed` (a sign-in finished, a server was added), and when the window comes back into
 * focus (a terminal install or a browser sign-in happened outside the app). A late answer never replaces a newer one.
 */
export function useRequirements(pipelineId: string, { enabled = true, onChanged }: { enabled?: boolean; onChanged?: () => void } = {}) {
  const [items, setItems] = useState<RequirementItem[] | null>(null);
  const [setup, setSetupState] = useState<PipelineSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const refresh = useCallback(async () => {
    const id = ++seq.current;
    // Read apart, so a setup that loads still shows when the check itself fails (an older orchestrator).
    const [nextItems, nextSetup] = await Promise.allSettled([
      call('pipelines.requirements', { pipelineId }),
      call('pipelines.setup', { pipelineId }),
    ]);
    if (id !== seq.current) return;
    if (nextSetup.status === 'fulfilled') setSetupState(nextSetup.value);
    if (nextItems.status === 'fulfilled') {
      setItems(nextItems.value);
      setError(null);
    } else {
      setError(errorMessage(nextItems.reason));
    }
  }, [pipelineId]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    return listen((event) => {
      if (event.name === 'mcp.changed') void refresh();
    });
  }, [enabled, refresh]);
  useOnWindowFocus(() => void refresh(), enabled);

  /** Saves part of the setup (values, key links, MCP links, Run without it), then reads everything again. */
  const save = useCallback(
    async (change: SetupChange) => {
      const next = await call('pipelines.setSetup', { pipelineId, ...change });
      setSetupState(next);
      await refresh();
      changed.current?.();
      return next;
    },
    [pipelineId, refresh],
  );

  /** After a fix that went through another call (a sign-in, an import, an install): read again and tell the page. */
  const settle = useCallback(async () => {
    await refresh();
    changed.current?.();
  }, [refresh]);

  const ready = items !== null && !items.some((item) => item.required && item.state === 'missing');
  return { items, setup, error, ready, refresh, save, settle, retry: () => void refresh() };
}

export type RequirementsState = ReturnType<typeof useRequirements>;
