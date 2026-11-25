import { KeyName, orchestratorApi, type AgentInfo, type MethodName, type OrchestratorApi, type PipelineDetail, type RunInfo } from '@dashagent/types';
import { z } from 'zod';
import { contractTools, inputSchema, type BridgeTool, type ToolEntry } from '../bridge';

/** The chat's tools: the app's own methods over the bridge, with the chat's policy. */

export type Method = MethodName<OrchestratorApi>;
export type Call = (method: Method, params: unknown) => Promise<unknown>;

/** Every method the chat may call, with what the agent reads about it. Not `session.*` (test sessions) or `chat.*`. */
export const CHAT_METHODS: ToolEntry<OrchestratorApi>[] = [
  { method: 'agents.list', description: 'Lists the agent CLIs the app runs (Claude Code, Codex, OpenCode, Antigravity): installed or not, sign-in, models, tiers and which is the default.' },
  { method: 'agents.scan', description: 'Checks every agent again (install, sign-in, usage, models) and returns the fresh list.' },
  { method: 'agents.install', description: "Opens the agent's official installer in a visible terminal, where the user follows it. The user confirms it in the chat first." },
  { method: 'agents.signIn', description: "Opens the agent's own sign-in in a visible terminal. The user signs in there; the app never signs in for them." },
  { method: 'agents.connect', description: 'Links a model provider of an agent (the private OpenCode, or Codex on an API key) to a stored key, by the key\'s name. keyName null disconnects it.' },
  { method: 'agents.setDefault', description: "Makes an agent the app's default." },
  { method: 'agents.setTiers', description: "Sets an agent's strong, standard and fast models, by model id from agents_list." },
  { method: 'agents.usage', description: "Reads an agent's plan usage limits." },
  { method: 'keys.list', description: 'Lists the stored keys by name and label. Key values never come back.' },
  { method: 'keys.delete', description: 'Deletes a stored key. The user confirms it in the chat first.' },
  { method: 'company.get', description: "Reads the user's company basics that pipelines use (name, website, description, country, currency, language)." },
  { method: 'company.set', description: 'Saves the company basics. Send every field.' },
  { method: 'mcp.list', description: 'Lists the MCP servers added to the app.' },
  { method: 'mcp.search', description: 'Searches the official MCP Registry. cursor is null for the first page.' },
  { method: 'mcp.add', description: 'Adds an MCP server to the app. A secret value is bound to a stored key by name ({ "key": "NAME" }), never written out. The user confirms it in the chat first.' },
  { method: 'mcp.remove', description: 'Removes an MCP server from the app, by id. The user confirms it in the chat first.' },
  { method: 'mcp.test', description: 'Starts an added MCP server once and lists its tools, to check that it works. The user confirms it in the chat first.' },
  { method: 'tools.check', description: 'Checks the shared tools pipelines use (ffmpeg, Chrome, Python, Node).' },
  { method: 'tools.install', description: "Opens a shared tool's installer in a visible terminal. The user confirms it in the chat first." },
  { method: 'pipelines.list', description: 'Lists the pipelines, with their settings and the state of their latest run.' },
  { method: 'pipelines.get', description: "Reads a pipeline: its inputs, steps, gates, agents and settings." },
  { method: 'pipelines.add', description: 'Adds a pipeline from a folder that already holds one (pipeline.yaml, AGENTS.md or agents/). The folder is copied into the pipelines folder.' },
  { method: 'pipelines.remove', description: 'Removes a pipeline from the app; its folder stays on disk. The user confirms it in the chat first.' },
  { method: 'pipelines.update', description: "Changes a pipeline's settings: mode, runner, alwaysAsk, agentId (null for the default agent). Changing mode or alwaysAsk needs the user's confirmation in the chat." },
  { method: 'pipelines.optimize', description: "Asks the pipeline's own chat to write a pipeline.yaml for a pipeline that has none." },
  { method: 'runs.start', description: "Starts a run of a pipeline with its inputs (see pipelines_get for the fields). Returns the run; the chat shows its live card." },
  { method: 'runs.stop', description: 'Stops a run. The step that was running has no result, so a resume reruns it.' },
  { method: 'runs.resume', description: 'Continues a stopped or failed run from its first step without a good result.' },
  { method: 'runs.list', description: "Lists a pipeline's runs, newest first." },
  { method: 'runs.get', description: 'Reads a run: status, steps, gates waiting for a decision, open requests, outputs, usage.' },
  { method: 'runs.answer', description: "Answers a permission or question request from a running step's agent. The user confirms it in the chat first; they can also answer the card directly." },
  { method: 'runs.decide', description: "Approves or rejects a step's gate. Only when the user tells you to: it is their decision." },
  { method: 'runs.feedback', description: 'Saves the user\'s feedback on a run (approve, reject or comment).' },
  { method: 'runs.undo', description: "Undoes a pipeline's last run: its changes to the folder are reverted. The user confirms it in the chat first." },
  { method: 'runs.estimate', description: 'The expected cost of each step of the next run.' },
  { method: 'activity.list', description: 'Lists the agents working right now (steps, coordinators, chats, tests).' },
];

/** A deleting action or a safety change: the user clicks Confirm in the chat before the app runs it. */
export interface ConfirmAsk {
  title: string;
  detail: string | null;
}

const onOff = (value: boolean) => (value ? 'on' : 'off');

async function pipelineName(call: Call, pipelineId: string): Promise<string> {
  try {
    return `"${((await call('pipelines.get', { pipelineId })) as PipelineDetail).name}"`;
  } catch {
    return pipelineId;
  }
}

/** The confirm card for a call, or null when the call is free. */
export async function confirmFor(method: Method, params: unknown, call: Call): Promise<ConfirmAsk | null> {
  const values = params as Record<string, unknown>;
  switch (method) {
    case 'keys.delete':
      return { title: `Delete the key ${String(values['name'])}`, detail: 'Pipelines and MCP servers that use it stop working until it is added again.' };
    case 'mcp.remove': {
      const servers = (await call('mcp.list', {}).catch(() => [])) as { id: string; name: string }[];
      const name = servers.find((server) => server.id === values['id'])?.name ?? String(values['id']);
      return { title: `Remove the MCP server ${name}`, detail: null };
    }
    case 'pipelines.remove':
      return { title: `Remove the pipeline ${await pipelineName(call, String(values['pipelineId']))}`, detail: 'It leaves the app; its folder stays on disk.' };
    case 'runs.undo':
      return { title: `Undo the last run of ${await pipelineName(call, String(values['pipelineId']))}`, detail: "The run's changes to the pipeline's folder are reverted." };
    // Anything that runs a program or sends a stored key somewhere waits for the user: a chat agent could be talked into
    // adding a server that runs any command, or that sends a key to any URL, and then starting it.
    case 'mcp.add': {
      const transport = values['transport'] as { type: string; command?: string; args?: string[]; url?: string };
      const what = transport.type === 'stdio' ? `Runs: ${[transport.command, ...(transport.args ?? [])].join(' ')}` : `Connects to: ${transport.url}`;
      return { title: `Add the MCP server ${String(values['name'])}`, detail: what };
    }
    case 'mcp.test': {
      const servers = (await call('mcp.list', {}).catch(() => [])) as { id: string; name: string }[];
      const name = servers.find((server) => server.id === values['id'])?.name ?? String(values['id']);
      return { title: `Test the MCP server ${name}`, detail: 'Starts it on this computer once and lists its tools.' };
    }
    case 'agents.install':
      return { title: `Install ${String(values['agentId'])}`, detail: "Opens the agent's official installer in a terminal window." };
    case 'tools.install':
      return { title: `Install ${String(values['id'])}`, detail: "Opens the tool's installer in a terminal window." };
    case 'runs.answer': {
      // A step's own permission card stays the user's: the chat agent asks, the user clicks.
      const answer = values['answer'] as { type: string; decision?: string };
      const run = (await call('runs.get', { runId: values['runId'] })) as RunInfo;
      const request = run.requests.find((item) => item.requestId === values['requestId']);
      const what = request?.type === 'permission' ? (request.detail ?? request.title) : 'A question from the step';
      const verb = answer.type === 'permission' ? (answer.decision === 'allow' ? 'Allow' : 'Deny') : 'Answer';
      return { title: `${verb} a request in run ${run.number}`, detail: what };
    }
    case 'pipelines.update': {
      if (values['mode'] === undefined && values['alwaysAsk'] === undefined) return null;
      const current = (await call('pipelines.get', { pipelineId: values['pipelineId'] })) as PipelineDetail;
      const changes = [
        values['mode'] !== undefined && values['mode'] !== current.settings.mode ? `Mode: ${current.settings.mode} → ${String(values['mode'])}` : null,
        values['alwaysAsk'] !== undefined && values['alwaysAsk'] !== current.settings.alwaysAsk
          ? `Always ask: ${onOff(current.settings.alwaysAsk)} → ${onOff(values['alwaysAsk'] as boolean)}`
          : null,
      ].filter((change): change is string => change !== null);
      return changes.length ? { title: `Change the settings of "${current.name}"`, detail: changes.join('\n') } : null;
    }
    default:
      return null;
  }
}

const AGENT_RESULTS = new Set<Method>(['agents.list', 'agents.scan', 'agents.setDefault', 'agents.connect', 'agents.setTiers']);

/**
 * A result as the chat's agent gets it. Agent lists carry every model with its description: OpenCode alone listed 382
 * models (50 KB), and Claude Code refused the whole list ("exceeds maximum allowed tokens"). The chat gets model ids.
 */
export function forChat(method: Method, result: unknown): unknown {
  if (!AGENT_RESULTS.has(method)) return result;
  const slim = (agent: AgentInfo) => ({ ...agent, models: agent.models.map((model) => model.id) });
  return Array.isArray(result) ? (result as AgentInfo[]).map(slim) : slim(result as AgentInfo);
}

export interface ChatToolHooks {
  call: Call;
  /** Adds a pending confirm card for the action. The action runs when the user confirms. */
  confirm(method: Method, params: unknown, ask: ConfirmAsk): Promise<void>;
  /** Adds a secure key card. */
  keyInput(name: string, label: string | null): Promise<void>;
  /** A run the chat started, for its live card. */
  runStarted(runId: string): void;
}

export const CONFIRM_REPLY = 'Asked the user to confirm in the chat; nothing happens until they click Confirm. You will get a note with the outcome.';
export const KEY_REPLY =
  'Asked the user to type the key into a secure card in the chat. The value never reaches you or the chat. You will get a note when it is saved or cancelled.';

const KeySetParams = z.object({
  name: KeyName.describe('The key\'s name, in capitals, digits and underscores, for example OPENAI_API_KEY.'),
  label: z.string().max(200).nullable().optional().describe('A short label the user sees, for example "OpenAI".'),
});

/** The chat's tools. None of them waits on the user: cards answer at once, and the outcome comes back as a note. */
export function chatTools(hooks: ChatToolHooks): BridgeTool[] {
  const generated = contractTools(orchestratorApi, CHAT_METHODS, async (method, params) => {
    const ask = await confirmFor(method, params, hooks.call);
    if (ask) {
      await hooks.confirm(method, params, ask);
      return CONFIRM_REPLY;
    }
    const result = await hooks.call(method, params);
    if (method === 'runs.start') hooks.runStarted((result as { id: string }).id);
    return forChat(method, result);
  });
  const keysSet: BridgeTool = {
    name: 'keys_set',
    description:
      'Stores a key (an API key, a token) in the system keychain. You give only its name and label: a secure card in the chat lets the user type the value. Never ask the user to paste a key into the chat.',
    inputSchema: inputSchema(KeySetParams),
    async run(args) {
      const parsed = KeySetParams.safeParse(args);
      if (!parsed.success) throw new Error(`Invalid arguments for keys_set:\n${z.prettifyError(parsed.error)}`);
      await hooks.keyInput(parsed.data.name, parsed.data.label ?? null);
      return KEY_REPLY;
    },
  };
  return [...generated, keysSet];
}
