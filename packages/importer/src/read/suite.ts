import { loadSuite, type Suite } from '@dashagent/suite';
import type { Draft } from '../draft';
import { listFiles } from '../files';
import { addDomain, addKey, keep, newBag, note, type Bag } from './collect';
import { toDraftField } from './baseline';
import type { PluginMeta } from './plugin';
import { readSkill, skillFolders } from './parts';

/** Agent-native config a suite folder may carry: listed by the scan, never copied (the build regenerates it). */
export const NATIVE_CONFIG = /^(\.claude|\.codex|\.opencode|\.agents)\/|^(opencode\.jsonc?|CLAUDE\.md)$/;

/**
 * A folder that already holds a Dashagent suite: its own files are the draft (no import agent). Everything is
 * kept as it is, except agent-native config, which the build regenerates.
 */
export async function readDashagent(bag: Bag): Promise<{ meta: PluginMeta; draft: Draft; suite: Suite }> {
  const result = await loadSuite(bag.root);
  if (!result.ok) throw new Error(`The suite doesn't load: ${result.problems.map((problem) => problem.message).join(' ')}`);
  const { suite } = result;
  const { declares } = suite;

  for (const agent of suite.agents) {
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
  for (const key of declares.keys) addKey(bag, key.name, 'suite.yaml', { title: key.title, description: key.description, required: key.required });
  for (const domain of declares.domains) addDomain(bag, domain.host, 'suite.yaml', domain.why);
  for (const tool of declares.requirements.tools) bag.tools.add(tool);
  bag.inputs.push(...suite.inputs);
  bag.setup.push(...declares.setup);

  bag.keep.length = 0;
  for (const path of bag.files) {
    if (NATIVE_CONFIG.test(path)) continue;
    keep(bag, path);
  }
  if ([...bag.files].some((path) => NATIVE_CONFIG.test(path))) note(bag, "The suite's agent-native files (.claude, .codex, .opencode, .agents) are regenerated, not copied.");

  const draft: Draft = {
    name: suite.name,
    ...(suite.description ? { description: suite.description } : {}),
    ...(suite.declaredRunner ? { runner: suite.declaredRunner } : {}),
    ...(suite.coordinator ? { coordinator: suite.coordinator } : {}),
    ...(suite.rules ? { rules: suite.rules.slice(0, 20000) } : {}),
    agents: suite.agents.map((agent) => ({ name: agent.name, ...(agent.tier ? { tier: agent.tier } : {}), from: agent.file })),
    steps: suite.steps.map((step) => ({
      id: step.id,
      agent: step.agent,
      tier: step.tier,
      ...(step.gate
        ? { gate: { kind: step.gate.kind, ...(step.gate.label ? { label: step.gate.label } : {}), ...(step.gate.cost ? { cost: priced(step.gate.cost) } : {}) } }
        : {}),
      ...(step.outputs.length > 0 ? { outputs: step.outputs } : {}),
    })),
    ...(suite.hasManifest ? { inputs: suite.inputs.map(toDraftField) } : {}),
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
    meta: { name: suite.name, title: null, description: suite.description, version: suite.version, author: declares.author, license: declares.license },
    draft,
    suite,
  };
}

/**
 * The draft a suite folder stands for, as an update's baseline when no draft was stored (imports from before
 * drafts were). Agents carry their instructions, so it holds on its own against any source.
 */
export async function draftFromSuite(folder: string): Promise<Draft> {
  const { draft, suite } = await readDashagent(newBag(folder, await listFiles(folder)));
  return {
    ...draft,
    agents: suite.agents.map((agent) => ({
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
