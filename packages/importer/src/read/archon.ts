import { posix } from 'node:path';
import type { Draft, DraftAgent } from '../draft';
import { asString, asStrings, isRecord, readText } from '../files';
import { parseMarkdown, parseYaml } from '../frontmatter';
import { slug, tierFromModel } from '../names';
import { addDomainsFromText, addScript, addTool, addToolsFromCommand, note, type Bag } from './collect';
import { field } from './parts';
import type { PluginMeta } from './plugin';

/**
 * An Archon workflow (a DAG of nodes). The mapping (formats.md question 12, settled here):
 * - nodes run in `depends_on` order (parallel layers flatten to a sequence), each writing `out/<id>.md`;
 * - `prompt` and `command` nodes become agent steps (a command file is kept verbatim);
 * - `bash` and `script` nodes become agent steps that run the command (listed as shell steps on the review);
 * - an approval (`approval`, or `wait` with an approval form) becomes the gate of the steps that depend on it;
 * - `when`, `loop`, `cancel`, other waits, `include`, `workflow` and `output_format` become notes.
 */
export async function readArchon(bag: Bag, entry: string): Promise<{ meta: PluginMeta; draft: Partial<Draft>; rules: string }> {
  const workflow = parseYaml((await readText(bag.root, entry)) ?? '');
  if (!isRecord(workflow) || !Array.isArray(workflow.nodes)) throw new Error(`${entry} isn't an Archon workflow.`);
  const name = asString(workflow.name) ?? posix.basename(entry).replace(/\.ya?ml$/i, '');
  const defaultTier = tierFromModel(asString(workflow.model));
  if (asString(workflow.provider)) note(bag, `The workflow asks for ${workflow.provider}; here the pipeline runs on your chosen agent.`);
  if (workflow.model !== undefined) note(bag, `Model tier words: small → fast, medium → standard, large → strong.`);

  if (isRecord(workflow.inputs)) {
    for (const [id, raw] of Object.entries(workflow.inputs)) {
      const input = isRecord(raw) ? raw : {};
      bag.inputs.push(field({ id, type: 'text', description: asString(input.description), required: input.required === true, default: input.default }));
    }
  }

  const nodes = workflow.nodes.filter(isRecord).filter((node) => asString(node.id));
  const order = topoOrder(nodes);
  const approvals = new Map<string, { label: string }>();
  const agents: DraftAgent[] = [];
  const steps: NonNullable<Draft['steps']> = [];

  for (const node of order) {
    const id = slug(String(node.id), 'node');
    const tier = tierFromModel(asString(node.model)) ?? defaultTier;
    const gate = asStrings(node.depends_on)
      .map((dep) => approvals.get(slug(dep, 'node')))
      .find(Boolean);
    const when = asString(node.when);
    const preface = when ? `In the original workflow this step ran only when \`${when}\`.\n\n` : '';
    const output = `out/${id}.md`;
    if (asString(node.output_format) !== null || isRecord(node.output_format)) {
      note(bag, `The node "${id}" asked for structured output (output_format); its instructions say so.`);
    }
    const outputText = isRecord(node.output_format) ? `\n\nEnd with JSON matching this schema:\n\n${JSON.stringify(node.output_format, null, 2)}` : '';

    let agent: DraftAgent | null = null;
    if (asString(node.prompt)) {
      agent = { name: id, description: `The "${id}" step of ${name}.`, instructions: `${preface}${String(node.prompt).trim()}${outputText}\n\nSave your result to ${output}.` };
    } else if (asString(node.command)) {
      const command = String(node.command);
      const file = `.archon/commands/${command}.md`;
      if (bag.files.has(file)) {
        const description = asString(parseMarkdown((await readText(bag.root, file)) ?? '').data.description);
        agent = { name: id, description: (description ?? `The "${id}" step of ${name}.`).slice(0, 500), from: file };
        bag.commands.push({ name: slug(command), description, file, argumentHint: null });
        if (preface) note(bag, `The step "${id}" ran only when \`${when}\` in the original workflow.`);
      } else {
        note(bag, `The node "${id}" runs the command "${command}", which isn't in the source; it was left out.`);
      }
    } else if (asString(node.bash) || asString(node.script)) {
      const code = String(node.bash ?? node.script).trim();
      const kind = node.bash ? 'bash' : 'script';
      addScript(bag, { path: entry, kind: 'shellStep', runs: code, when: `node ${id}${gate ? ', after approval' : ''}`, detail: `${kind} node ${id}` });
      addDomainsFromText(bag, code, entry);
      addToolsFromCommand(bag, code);
      addTool(bag, kind === 'bash' ? 'bash' : asString(node.runtime) === 'uv' ? 'uv' : 'bun');
      agent = {
        name: id,
        description: `Runs the "${id}" ${kind} step of ${name}.`,
        tier: 'fast',
        instructions: `${preface}Run this ${kind === 'bash' ? 'shell command' : `${asString(node.runtime) ?? 'bun'} script`} from the pipeline folder, once, and save its output to ${output}. Don't change it.\n\n\`\`\`${kind === 'bash' ? 'sh' : ''}\n${code}\n\`\`\``,
      };
    } else if (isRecord(node.approval) || (isRecord(node.wait) && (node.wait.form === 'approval' || isRecord(node.wait.form)))) {
      const spec = isRecord(node.approval) ? node.approval : (node.wait as Record<string, unknown>);
      const label = (asString(spec.message) ?? asString(spec.attention) ?? `Approve ${id}`).split('\n')[0]!.slice(0, 200);
      approvals.set(id, { label });
      continue;
    } else {
      const mode = ['loop', 'loop_group', 'wait', 'cancel', 'include', 'workflow'].find((key) => node[key] !== undefined) ?? 'unknown';
      note(bag, `The ${mode} node "${id}" has no equivalent in a pipeline; it was left out.`);
      continue;
    }
    if (!agent) continue;
    if (tier && !agent.tier) agent.tier = tier;
    agents.push(agent);
    steps.push({
      agent: agent.name,
      ...(agent.tier ? { tier: agent.tier } : {}),
      ...(gate ? { gate: { kind: 'approval' as const, label: gate.label } } : {}),
      outputs: [output],
    });
  }
  if (approvals.size > 0 && !steps.some((step) => step.gate)) note(bag, 'An approval node had no step after it; it was left out.');

  const rules = [
    `# ${name}`,
    '',
    asString(workflow.description) ?? '',
    '',
    'Imported from an Archon workflow. Each step writes its result to `out/<step>.md`.',
    'In the instructions, `$<step>.output` means the file `out/<step>.md`, and `$INPUTS.<name>` or `$INPUTS_<NAME>` means the input of that name.',
  ].join('\n');
  return {
    meta: { name, title: null, description: asString(workflow.description), version: null, author: null, license: null },
    draft: { agents, steps },
    rules,
  };
}

/** Kahn's order from `depends_on`, keeping file order among ready nodes. Unknown or cyclic links fall back to file order. */
function topoOrder(nodes: Record<string, unknown>[]): Record<string, unknown>[] {
  const ids = new Set(nodes.map((node) => String(node.id)));
  const done = new Set<string>();
  const order: Record<string, unknown>[] = [];
  while (order.length < nodes.length) {
    const next = nodes.find((node) => !done.has(String(node.id)) && asStrings(node.depends_on).every((dep) => done.has(dep) || !ids.has(dep)));
    const pick = next ?? nodes.find((node) => !done.has(String(node.id)))!;
    done.add(String(pick.id));
    order.push(pick);
  }
  return order;
}
