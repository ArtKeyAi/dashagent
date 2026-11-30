import type { AgentInfo, ModelPick, ModelPreviewItem, ModelTarget, SuiteDetail } from '@dashagent/types';
import { useCallback, useEffect, useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { EffortPicker } from '@/agents/effort-picker';
import { ModelPicker } from '@/agents/model-picker';
import { modelOf, modelOn, withEffort } from '@/agents/models';
import { useAgentList } from '@/agents/use-models';
import { call, errorMessage, listen } from '@/lib/data';

/**
 * The editor's model picks (M6b). Where each subagent runs now comes from `models.preview`; a pick pins it
 * with `suites.setModelPin`. Pins are the app's data, not the suite's files, so they save at once: they never
 * join the draft, the Save bar or Changes. The file's `tier:` stays as written, a hint this page doesn't edit.
 */

export const targetKey = (target: ModelTarget) => (target.kind === 'orchestrator' ? 'orchestrator' : `agent:${target.agent}`);

export interface EditorModels {
  items: ModelPreviewItem[] | null;
  agents: AgentInfo[] | null;
  /** The target whose pin is being saved. */
  pending: string | null;
  error: string | null;
  find: (target: ModelTarget) => ModelPreviewItem | null;
  pin: (target: ModelTarget, pick: ModelPick | null) => void;
}

/** Reads the preview once per saved suite, and again when picks, moves or limits change. */
export function useEditorModels(suite: SuiteDetail): EditorModels {
  const agents = useAgentList();
  const [items, setItems] = useState<ModelPreviewItem[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      call('models.preview', { suiteId: suite.id }).then(
        (next) => live && setItems(next),
        () => live && setItems((current) => current ?? []),
      );
    const stop = listen((event) => {
      if (event.name === 'models.changed') void read();
    });
    void read();
    return () => {
      live = false;
      stop();
    };
  }, [suite]);

  const find = useCallback(
    (target: ModelTarget) => items?.find((item) => targetKey(item.target) === targetKey(target)) ?? null,
    [items],
  );

  const pin = useCallback(
    (target: ModelTarget, pick: ModelPick | null) => {
      const key = targetKey(target);
      setPending(key);
      setError(null);
      call('suites.setModelPin', { suiteId: suite.id, target, pick })
        .then(setItems, (cause: unknown) => setError(errorMessage(cause)))
        .finally(() => setPending(null));
    },
    [suite.id],
  );

  return { items, agents, pending, error, find, pin };
}

/**
 * A subagent's model: "Automatic (Opus 5.5)" or your pick, as a compact picker, then the pick's thinking level (M6f)
 * when its model offers levels. One that isn't saved yet has nothing to pin, so it says Automatic until Save.
 */
export function TargetModel({
  models,
  target,
  name,
  variant = 'ghost',
  id,
}: {
  models: EditorModels;
  target: ModelTarget | null;
  name: string;
  variant?: 'ghost' | 'field';
  id?: string;
}) {
  const item = target ? models.find(target) : null;
  if (!target) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="flex h-7 min-w-0 shrink items-center truncate px-2 text-body text-fg-tertiary">
            Automatic
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">Save to pick its model</TooltipContent>
      </Tooltip>
    );
  }
  const route = item?.route ?? null;
  const pick = item?.pick ?? null;
  return (
    <>
      <ModelPicker
        id={id}
        variant={variant}
        value={pick}
        onChange={(next) => models.pin(target, next)}
        agents={models.agents}
        // Without a pick of its own it follows the suite's or your pick ("Pinned"), else Automatic's. With its own pick
        // the route is the pick's, so what it would fall back to isn't known here: plain "Automatic".
        autoLabel={item?.pick || !route ? 'Automatic' : `${route.pinned ? 'Pinned' : 'Automatic'} (${variant === 'ghost' ? route.modelLabel : modelOn(route)})`}
        autoHint={item?.pick ? 'Drop this pick: the suite’s and your picks, else Automatic, decide' : route ? `${modelOn(route)}: ${route.reason}` : null}
        short={variant === 'ghost' && route ? route.modelLabel : undefined}
        busy={models.pending === targetKey(target)}
        disabled={models.items === null}
        label={`Model for ${name}`}
        // In a list row the title keeps its room first; the picker gives way, truncated, with the whole name in its title.
        className={variant === 'ghost' ? 'min-w-0 max-w-[220px] shrink' : undefined}
      />
      {pick && (
        <EffortPicker
          model={modelOf(pick, models.agents)}
          value={pick.effort}
          onChange={(effort) => models.pin(target, withEffort(pick, effort))}
          label={`Thinking for ${name}`}
          disabled={models.pending !== null}
          className={variant === 'ghost' ? 'shrink-0' : 'appear self-start pl-[11px]'}
        />
      )}
    </>
  );
}
