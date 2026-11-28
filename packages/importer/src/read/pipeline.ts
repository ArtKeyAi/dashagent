import { loadPipeline, type Pipeline } from '@dashagent/pipeline';
import type { Draft } from '../draft';
import { listFiles } from '../files';
import { addDomain, addKey, keep, newBag, note, type Bag } from './collect';
import { toDraftField } from './baseline';
import type { PluginMeta } from './plugin';
import { readSkill, skillFolders } from './parts';

/** Agent-native config a pipeline folder may carry: listed by the scan, never copied (the build regenerates it). */
export const NATIVE_CONFIG = /^(\.claude|\.codex|\.opencode|\.agents)\/|^(opencode\.jsonc?|CLAUDE\.md)$/;

/**
 * A folder that already holds a Dashagent pipeline: its own files are the draft (no import agent). Everything is
 * kept as it is, except agent-native config, which the build regenerates.
 */
export async function readDashagent(bag: Bag): Promise<{ meta: PluginMeta; draft: Draft; pipeline: Pipeline }> {
  const result = await loadPipeline(bag.root);
  if (!result.ok) throw new Error(`The pipeline doesn't load: ${result.problems.map((problem) => problem.message).join(' ')}`);
  const { pipeline } = result;
  const { declares } = pipeline;

  for (const agent of pipeline.agents) {
    bag.agents.push({
      name: agent.name,
      description: agent.description,
      tier: agent.tier,
      tools: null,
      maxTurns: null,
      model: null,
      body: agent.body,
      file: agent.file,
      harness: 'dashagent',
    });
  }
  for (const folder of skillFolders(bag, 'skills')) await readSkill(bag, folder);
  for (const key of declares.keys) addKey(bag, key.name, 'pipeline.yaml', { title: key.title, description: key.description, required: key.required });
  for (const domain of declares.domains) addDomain(bag, domain.host, 'pipeline.yaml', domain.why);
  for (const tool of declares.requirements.tools) bag.tools.add(tool);
  bag.inputs.push(...pipeline.inputs);
  bag.setup.push(...declares.setup);

  bag.keep.length = 0;
  for (const path of bag.files) {
    if (NATIVE_CONFIG.test(path)) continue;
    keep(bag, path);
  }
  if ([...bag.files].some((path) => NATIVE_CONFIG.test(path))) note(bag, "The pipeline's agent-native files (.claude, .codex, .opencode, .agents) are regenerated, not copied.");

  const draft: Draft = {
    name: pipeline.name,
    ...(pipeline.description ? { description: pipeline.description } : {}),
    ...(pipeline.declaredRunner ? { runner: pipeline.declaredRunner } : {}),
    ...(pipeline.coordinator ? { coordinator: pipeline.coordinator } : {}),
    ...(pipeline.rules ? { rules: pipeline.rules.slice(0, 20000) } : {}),
    agents: pipeline.agents.map((agent) => ({ name: agent.name, ...(agent.tier ? { tier: agent.tier } : {}), from: agent.file })),
    steps: pipeline.steps.map((step) => ({
      id: step.id,
      agent: step.agent,
      tier: step.tier,
      ...(step.gate
        ? { gate: { kind: step.gate.kind, ...(step.gate.label ? { label: step.gate.label } : {}), ...(step.gate.cost ? { cost: priced(step.gate.cost) } : {}) } }
        : {}),
      ...(step.outputs.length > 0 ? { outputs: step.outputs } : {}),
    })),
    ...(pipeline.hasManifest ? { inputs: pipeline.inputs.map(toDraftField) } : {}),
    setup: declares.setup.map(toDraftField),
    keys: declares.keys.map((key) => ({ name: key.name, title: key.title, required: key.required, ...(key.description ? { description: key.description } : {}) })),
    domains: declares.domains.map((domain) => ({ host: domain.host, ...(domain.why ? { why: domain.why } : {}) })),
    paidActions: declares.paidActions
      .filter((action) => action.kind !== 'approval')
      .map((action) => ({
        label: action.label,
        kind: action.kind as 'money',
        ...(action.cost ? { cost: priced(action.cost) } : {}),
        ...(action.step ? { step: action.step } : {}),
      })),
    requirements: {
      tools: declares.requirements.tools,
      gpu: declares.requirements.gpu,
      ...(declares.requirements.notes ? { notes: declares.requirements.notes } : {}),
      ...(declares.requirements.files?.length ? { files: declares.requirements.files } : {}),
      ...(declares.requirements.mcp?.length
        ? {
            mcp: declares.requirements.mcp.map((need) => ({
              name: need.name,
              ...(need.title ? { title: need.title } : {}),
              ...(need.why ? { why: need.why } : {}),
              ...(need.tools.length > 0 ? { tools: need.tools } : {}),
              ...(need.required ? {} : { required: false }),
            })),
          }
        : {}),
    },
    ...(declares.minTier ? { minTier: declares.minTier } : {}),
  };
  return {
    meta: { name: pipeline.name, title: null, description: pipeline.description, version: pipeline.version, author: declares.author, license: declares.license },
    draft,
    pipeline,
  };
}

/**
 * The draft a pipeline folder stands for, as an update's baseline when no draft was stored (imports from before
 * drafts were). Agents carry their instructions, so it holds on its own against any source.
 */
export async function draftFromPipeline(folder: string): Promise<Draft> {
  const { draft, pipeline } = await readDashagent(newBag(folder, await listFiles(folder)));
  return {
    ...draft,
    agents: pipeline.agents.map((agent) => ({
      name: agent.name,
      ...(agent.description ? { description: agent.description.slice(0, 500) } : {}),
      ...(agent.tier ? { tier: agent.tier } : {}),
      instructions: (agent.body.trim() || `The ${agent.name} step.`).slice(0, 20000),
    })),
  };
}

function priced(cost: { amount: number; currency: string; per: string | null }) {
  return { amount: cost.amount, currency: cost.currency, ...(cost.per ? { per: cost.per } : {}) };
}
