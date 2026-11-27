import { AGENT_NAMES } from '@dashagent/agents';
import { AgentId, ModelPick, ModelTarget, PipelineId, Role, type ModelPreviewItem, type ModelsState, type PipelineDetail } from '@dashagent/types';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../bridge';
import { timeText } from '../usage/text';
import { CONFIRM_REPLY, type ChatToolHooks } from './tools';

/**
 * The chat's tools for smart model choosing (M6b), the parity of Settings → Models, a pipeline's Models and the editor's
 * picker: read the picks, set a global, pipeline or step pick, preview where each step runs, and answer an 80%
 * suggestion (Move behind a confirm card). A turn a dashboard's message started changes none of them.
 */

export const ONLY_YOU_MODELS = "Only you choose models and move work between agents: a dashboard's message can't. Ask in your own words, or use Settings → Models.";

const Pick = ModelPick.nullable().describe('An agent and one of its model ids (from agents_list), or null for Automatic.');
const SetParams = z.object({ role: Role.describe('The kind of work: code (UI code), writing, extraction, summary or general.'), pick: Pick });
const PipelineSetParams = z.object({
  pipelineId: PipelineId,
  role: z.enum([...Role.options, 'all']).describe('A kind of work, or all of the pipeline\'s work.'),
  pick: Pick,
});
const PinParams = z.object({
  pipelineId: PipelineId,
  target: ModelTarget.describe('A step ({ kind: "step", workflow, step }) or a subagent wherever it runs ({ kind: "agent", agent }).'),
  pick: Pick,
});
const PreviewParams = z.object({ pipelineId: PipelineId, workflow: z.string().min(1).max(40).optional() });
const MoveParams = z.object({
  agentId: AgentId.describe('The agent near its limit, from models_get\'s nudges.'),
  accept: z.boolean().describe('true moves movable work until the window resets; false is "Not now" for that window.'),
});

/** The routing state as the chat's agent gets it: picks, suggestions, Moves and limits, without the agents' model lists. */
function modelsForChat(state: ModelsState) {
  return {
    roles: state.roles.map(({ role, auto, pick }) => ({
      role,
      automatic: auto ? `${auto.modelLabel} on ${auto.agentId}` : null,
      pick,
    })),
    paidFallback: state.paidFallback,
    nearLimit: state.nudges.map((nudge) => ({
      agentId: nudge.agentId,
      window: nudge.windowLabel,
      usedPercent: Math.round(nudge.usedPercent),
      resetsAt: nudge.resetsAt,
      moveTo: nudge.to,
    })),
    moves: state.moves,
    limited: state.limited,
  };
}

const previewForChat = (items: ModelPreviewItem[]) =>
  items.map(({ target, title, route, pick }) => ({
    target,
    title,
    runsOn: route ? `${route.modelLabel} on ${route.agentId} · ${route.role} · ${route.reason}` : null,
    pick,
  }));

export function modelTools(hooks: ChatToolHooks): BridgeTool[] {
  const fromDashboard = () => hooks.fromDashboard?.() ?? false;
  const parse = <T extends z.ZodType>(schema: T, name: string, args: unknown): z.infer<T> => {
    const parsed = schema.safeParse(args);
    if (!parsed.success) throw new Error(`Invalid arguments for ${name}:\n${z.prettifyError(parsed.error)}`);
    return parsed.data;
  };
  const yours = () => {
    if (fromDashboard()) throw new Error(ONLY_YOU_MODELS);
  };
  return [
    {
      name: 'models_get',
      description:
        "Reads how work is routed to models: each kind of work's automatic model and the user's global pick, paid fallback (on, cap, spent this month), agents near a plan limit (80% of a 5-hour or weekly window) with where work could move, accepted Moves, and limited agents.",
      inputSchema: inputSchema(z.object({})),
      async run() {
        return modelsForChat((await hooks.call('models.get', {})) as ModelsState);
      },
    },
    {
      name: 'models_set',
      description:
        'Sets the user\'s global model for a kind of work (code, writing, extraction, summary, general), or clears it with pick null (Automatic). A pick pins that work to the model: it never moves, even near a limit.',
      inputSchema: inputSchema(SetParams),
      async run(args) {
        const params = parse(SetParams, 'models_set', args);
        yours();
        return modelsForChat((await hooks.call('models.set', params)) as ModelsState);
      },
    },
    {
      name: 'models_pipeline_set',
      description:
        "Sets a pipeline's own model for a kind of work, or for all its work (role \"all\"), or clears it with pick null. It wins over the global pick for that pipeline; a step's own pick wins over it.",
      inputSchema: inputSchema(PipelineSetParams),
      async run(args) {
        const { pipelineId, role, pick } = parse(PipelineSetParams, 'models_pipeline_set', args);
        yours();
        const detail = (await hooks.call('pipelines.get', { pipelineId })) as PipelineDetail;
        const models = { ...detail.settings.models };
        if (pick) models[role] = pick;
        else delete models[role];
        const updated = (await hooks.call('pipelines.update', { pipelineId, models })) as PipelineDetail;
        return { pipelineId, models: updated.settings.models ?? {} };
      },
    },
    {
      name: 'models_pin',
      description:
        "Pins one step of a workflow, or one subagent wherever it runs, to a model (or unpins it with pick null). The most specific pick: it wins over the pipeline's and the global ones. Answers with where each step now runs.",
      inputSchema: inputSchema(PinParams),
      async run(args) {
        const params = parse(PinParams, 'models_pin', args);
        yours();
        return previewForChat((await hooks.call('pipelines.setModelPin', params)) as ModelPreviewItem[]);
      },
    },
    {
      name: 'models_preview',
      description:
        "Shows where each step (and subagent) of a pipeline's workflows would run now: the model, the agent, the kind of work and why, and the user's own pick if any. Script steps run no model.",
      inputSchema: inputSchema(PreviewParams),
      async run(args) {
        const params = parse(PreviewParams, 'models_preview', args);
        return previewForChat((await hooks.call('models.preview', params)) as ModelPreviewItem[]);
      },
    },
    {
      name: 'models_move',
      description:
        "Answers an agent's near-limit suggestion (models_get's nearLimit) when the user asks: accept true moves movable work to the other agent until the window resets (the user confirms it on a card first); accept false is Not now, quiet until that window resets.",
      inputSchema: inputSchema(MoveParams),
      async run(args) {
        const params = parse(MoveParams, 'models_move', args);
        yours();
        if (!params.accept) return modelsForChat((await hooks.call('models.move', params)) as ModelsState);
        const state = (await hooks.call('models.get', {})) as ModelsState;
        const nudge = state.nudges.find((item) => item.agentId === params.agentId);
        const from = AGENT_NAMES[params.agentId];
        if (!nudge) throw new Error(`${from} isn't near a limit now, so there's nothing to move.`);
        if (!nudge.to) throw new Error(`No other signed-in agent can take ${from}'s work now.`);
        const to = AGENT_NAMES[nudge.to];
        const until = nudge.resetsAt ? ` until ${timeText(nudge.resetsAt)}` : ' until its window resets';
        await hooks.confirm('models.move', params, {
          title: `Move work from ${from} to ${to}${until}`,
          detail: `${from} is at ${Math.round(nudge.usedPercent)}% of its ${nudge.windowLabel}. Steps, tasks, dashboard edits, suggestions, learning and scheduled runs start on ${to} instead; chats, imports and work pinned to a model stay.`,
        });
        return CONFIRM_REPLY;
      },
    },
  ];
}
