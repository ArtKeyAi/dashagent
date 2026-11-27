import type { AgentInfo, ModelPick, ModelPreviewItem, ModelTarget, PipelineDetail } from '@dashagent/types';
import { useCallback, useEffect, useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { ModelPicker } from '@/agents/model-picker';
import { modelOn } from '@/agents/models';
import { useAgentList } from '@/agents/use-models';
import { call, errorMessage, listen } from '@/lib/data';

/**
 * The editor's model picks (M6b). Where each step and subagent runs now comes from `models.preview`; a pick pins it
 * with `pipelines.setModelPin`. Pins are the app's data, not the pipeline's files, so they save at once: they never
 * join the draft, the Save bar or Changes. The file's `tier:` stays as written, a hint this page doesn't edit.
 */

export const targetKey = (target: ModelTarget) => (target.kind === 'step' ? `step:${target.workflow}:${target.step}` : `agent:${target.agent}`);

export interface EditorModels {
  items: ModelPreviewItem[] | null;
  agents: AgentInfo[] | null;
  /** The target whose pin is being saved. */
  pending: string | null;
  error: string | null;
  find: (target: ModelTarget) => ModelPreviewItem | null;
  pin: (target: ModelTarget, pick: ModelPick | null) => void;
}

/** Reads the preview once per saved pipeline, and again when picks, moves or limits change. */
export function useEditorModels(pipeline: PipelineDetail): EditorModels {
  const agents = useAgentList();
  const [items, setItems] = useState<ModelPreviewItem[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      call('models.preview', { pipelineId: pipeline.id }).then(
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
  }, [pipeline]);

  const find = useCallback(
    (target: ModelTarget) => items?.find((item) => targetKey(item.target) === targetKey(target)) ?? null,
    [items],
  );

  const pin = useCallback(
    (target: ModelTarget, pick: ModelPick | null) => {
      const key = targetKey(target);
      setPending(key);
      setError(null);
      call('pipelines.setModelPin', { pipelineId: pipeline.id, target, pick })
        .then(setItems, (cause: unknown) => setError(errorMessage(cause)))
        .finally(() => setPending(null));
    },
    [pipeline.id],
  );

  return { items, agents, pending, error, find, pin };
}

/**
 * A step's or subagent's model: "Automatic (Opus 5.5)" or your pick, as a compact picker. A step that isn't saved yet
 * has no id to pin, so it says Automatic until Save.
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
  return (
    <ModelPicker
      id={id}
      variant={variant}
      value={item?.pick ?? null}
      onChange={(pick) => models.pin(target, pick)}
      agents={models.agents}
      // Without a pick of its own it follows the pipeline's or your pick ("Pinned"), else Automatic's. With its own pick
      // the route is the pick's, so what it would fall back to isn't known here: plain "Automatic".
      autoLabel={item?.pick || !route ? 'Automatic' : `${route.pinned ? 'Pinned' : 'Automatic'} (${variant === 'ghost' ? route.modelLabel : modelOn(route)})`}
      autoHint={item?.pick ? 'Drop this pick: the pipeline’s and your picks, else Automatic, decide' : route ? `${modelOn(route)}: ${route.reason}` : null}
      short={variant === 'ghost' && route ? route.modelLabel : undefined}
      busy={models.pending === targetKey(target)}
      disabled={models.items === null}
      label={`Model for ${name}`}
      // In a step's row the title keeps its room first; the picker gives way, truncated, with the whole name in its title.
      className={variant === 'ghost' ? 'min-w-0 max-w-[220px] shrink' : undefined}
    />
  );
}
