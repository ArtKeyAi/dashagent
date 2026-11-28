import { posix } from 'node:path';
import { defaultRunner, type Pipeline } from '@dashagent/pipeline';
import type { ImportReview, ReviewFile, ReviewMcpNeed, ReviewScript } from '@dashagent/types';
import type { CopyReport } from './copy';
import type { Draft } from './draft';
import type { SourceMcpEntry } from './mcp-entries';
import { pathMap, rewriteCommand, type PathMap } from './paths';
import { HOOKS_RUN_NOTE } from './read/hooks';
import { refsIn } from './read/collect';
import { keptTarget } from './read/keep';
import type { LeftOut, SourceScript, SourceSummary } from './summary';

/** The review the user sees before accepting: what the pipeline declares, every script and hook, keys, files. */

export interface ReviewInput {
  summary: SourceSummary;
  /** The checked draft (`checkDraft(...).draft`). */
  draft: Draft;
  /** Keys code found that the draft didn't declare (`checkDraft(...).undeclared.keys`). */
  undeclaredKeys: string[];
  /** What the check changed on its own (`checkDraft(...).warnings`). */
  warnings: string[];
  copy: CopyReport;
  /** The successful build. */
  build: { pipeline: Pipeline; files: ReviewFile[]; notes: string[]; leftOut?: LeftOut[] };
  /** Key names already in the keychain. */
  storedKeys: string[];
  /** MCP needs code found that the draft didn't declare (`checkDraft(...).undeclared.mcp`). */
  undeclaredMcp?: string[];
  /** Shared servers already in the app (Environment page), by the name agents see. */
  sharedServers?: Array<{ id: string; name: string }>;
  /** Entries from a project `.mcp.json` above the folder (`projectMcpEntries`). */
  sourceMcp?: SourceMcpEntry[];
}

export function buildReview(input: ReviewInput): ImportReview {
  const { summary, draft, copy, build } = input;
  const { pipeline } = build;
  const { declares } = pipeline;
  const stageFiles = new Set(build.files.map((file) => file.path));
  const mentions = draftText(draft);
  const map = pathMap(summary, draft);
  const foundIn = new Map(summary.keys.map((key) => [key.name, key.foundIn]));
  const domainsFound = new Map(summary.domains.map((domain) => [domain.host, domain.foundIn]));

  const notes = [...summary.notes, ...input.warnings, ...build.notes, ...(draft.notes ?? [])];
  if (declares.hooks.length > 0) notes.push(HOOKS_RUN_NOTE);
  const mcpNeeds = needsOf(input);
  for (const entry of input.sourceMcp ?? []) {
    if (entry.reason && mcpNeeds.some((need) => need.name === entry.name && need.metBy === 'none')) notes.push(`The MCP server "${entry.name}" in ${entry.file}: ${entry.reason}.`);
  }
  for (const file of summary.outside?.files ?? []) if (file.note) notes.push(`${file.to}: ${file.note}`);

  return {
    name: pipeline.name,
    description: pipeline.description,
    version: pipeline.version ?? summary.version,
    author: declares.author ?? summary.author,
    license: declares.license ?? summary.license,
    kind: summary.kind,
    runner: defaultRunner(pipeline),
    minTier: declares.minTier,
    steps: pipeline.steps.map((step) => {
      const agent = pipeline.agents.find((item) => item.name === step.agent);
      return { id: step.id, agent: step.agent, title: agent?.description ?? step.agent, tier: step.tier, gate: step.gate, outputs: step.outputs, locks: step.locks };
    }),
    agents: pipeline.agents.map((agent) => ({ name: agent.name, description: agent.description })),
    inputs: pipeline.inputs,
    setup: declares.setup,
    skills: declares.skills,
    scripts: summary.scripts.map((script) => reviewScript(script, summary, pipeline, stageFiles, mentions, map)),
    keys: [
      ...declares.keys.map((key) => ({
        name: key.name,
        title: key.title,
        description: key.description,
        required: key.required,
        foundIn: foundIn.get(key.name) ?? [],
        declared: !input.undeclaredKeys.includes(key.name),
        stored: input.storedKeys.includes(key.name),
      })),
      // A pipeline source is copied as it is: a key its files use but its pipeline.yaml doesn't declare still shows.
      ...summary.keys
        .filter((key) => !declares.keys.some((item) => item.name === key.name))
        .map((key) => ({ ...key, declared: false, stored: input.storedKeys.includes(key.name) })),
    ],
    domains: declares.domains.map((domain) => ({ ...domain, foundIn: domainsFound.get(domain.host) ?? [] })),
    paidActions: declares.paidActions,
    mcpServers: declares.mcpServers.map((server) => ({
      name: server.name,
      type: server.type,
      target: server.type === 'stdio' ? [server.command, ...server.args].join(' ') : server.url,
      keys: [...new Set((server.type === 'stdio' ? Object.values(server.env) : Object.values(server.headers)).flatMap(refsIn))],
    })),
    requirements: declares.requirements,
    files: build.files,
    skipped: [...copy.skipped, ...summary.leftOut, ...(build.leftOut ?? [])],
    secretsRemoved: copy.secretsRemoved.map((secret) => ({ path: secret.path, name: secret.name })),
    notes: [...new Set(notes)],
    merge: null,
    outside: (summary.outside?.files ?? []).map(({ from, to, kind, bytes, referencedIn, note }) => ({ from, to, kind, bytes, referencedIn, note })),
    mcpNeeds,
    hasDashboard: declares.hasDashboard,
  };
}

/**
 * Each MCP need and how it's met: by the pipeline's own server of that name, a shared server already in the app, an
 * entry in a project `.mcp.json` above the folder that can be added as it is, or nothing yet. Never carries a value.
 */
function needsOf(input: ReviewInput): ReviewMcpNeed[] {
  const { declares } = input.build.pipeline;
  const bundled = new Set(declares.mcpServers.map((server) => server.name));
  return (declares.requirements.mcp ?? []).map((need) => {
    const shared = input.sharedServers?.find((server) => server.name === need.name);
    const entry = input.sourceMcp?.find((item) => item.name === need.name);
    const metBy = bundled.has(need.name) ? 'bundled' : shared ? 'shared' : entry?.transport ? 'source' : 'none';
    return {
      name: need.name,
      title: need.title,
      why: need.why,
      tools: need.tools,
      required: need.required,
      declared: !(input.undeclaredMcp ?? []).includes(need.name),
      metBy,
      sharedServerId: metBy === 'shared' ? shared!.id : null,
      sourceEntry: entry && (metBy === 'source' || metBy === 'none') ? { file: entry.file, type: entry.type, target: entry.target, slots: entry.slots, reason: entry.reason } : null,
    };
  });
}

function reviewScript(
  script: SourceScript,
  summary: SourceSummary,
  pipeline: Pipeline,
  stageFiles: Set<string>,
  mentions: string,
  map: PathMap,
): ReviewScript {
  let path = script.path;
  let kept = false;
  // The build writes command lines with moved files under ${CLAUDE_PLUGIN_ROOT}.
  const runs = [script.runs, rewriteCommand(script.runs, map)];
  if (script.kind === 'hook') {
    kept = pipeline.declares.hooks.some((hook) => runs.includes(hook.command));
    if (kept) path = 'hooks/hooks.json';
  } else if (script.kind === 'mcpCommand') {
    kept = pipeline.declares.mcpServers.some((server) => server.type === 'stdio' && runs.includes([server.command, ...server.args].join(' ')));
    if (kept) path = '.mcp.json';
  } else if (script.kind === 'shellStep') {
    kept = pipeline.agents.some((agent) => agent.body.includes(script.runs));
  } else {
    const target = keptPath(summary, script.path);
    kept = target !== null && stageFiles.has(target);
    if (kept && target) path = target;
  }
  const needles = [script.path, posix.basename(script.path), ...(script.kind === 'mcpCommand' ? [script.detail.replace(/^stdio MCP server /, '')] : [])];
  if (script.kind === 'shellStep' || script.kind === 'inlineShell') needles.push(script.runs);
  const declared = needles.some((needle) => needle.length >= 4 && mentions.includes(needle));
  return { path, kind: script.kind, runs: script.runs, when: script.when, declared, kept };
}

/** Where a source file landed in the pipeline, or null when it wasn't kept. */
export function keptPath(summary: SourceSummary, path: string): string | null {
  return keptTarget(summary.keep, path) ?? (summary.outside?.copied.includes(path) ? path : null);
}

function draftText(draft: Draft): string {
  return [
    draft.rules,
    draft.description,
    ...(draft.notes ?? []),
    draft.requirements?.notes,
    ...draft.agents.flatMap((agent) => [agent.instructions, agent.description]),
    ...(draft.paidActions ?? []).map((action) => action.label),
  ]
    .filter(Boolean)
    .join('\n');
}
