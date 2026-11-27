import type { DeclaredCollection, InputField, StepInfo, WorkflowInfo } from '@dashagent/types';
import { z } from 'zod';
import { detected, names, shortHash, type Detected } from './signal';

/**
 * The dashboard's shape (M6b signal 4a): what the pipeline offers that a dashboard would show. It is snapshotted when
 * the dashboard is created, changed by an edit job or a suggestion is accepted; a later shape is compared with it.
 */

export const DashboardShape = z.object({
  version: z.literal(1),
  collections: z.array(z.object({ name: z.string(), title: z.string(), fields: z.array(z.string()) })),
  /** Step ids of a steps workflow; a free workflow has none. */
  workflows: z.array(z.object({ id: z.string(), title: z.string(), steps: z.array(z.string()) })),
  /** The kinds of files the steps write (`document`, `image`…). */
  outputs: z.array(z.string()),
  /** `outcomes:` field ids. */
  outcomes: z.array(z.string()),
});
export type DashboardShape = z.infer<typeof DashboardShape>;

/** What the shape is read from: a pipeline as `pipelines.get` returns it. */
export interface ShapeInput {
  steps: Array<Pick<StepInfo, 'id' | 'outputs'>>;
  workflows?: Array<Pick<WorkflowInfo, 'id' | 'title' | 'kind' | 'outputs'> & { steps: Array<Pick<StepInfo, 'id' | 'outputs'>> }>;
  declares: {
    collections?: Array<Pick<DeclaredCollection, 'name' | 'title'> & { fields: Array<Pick<InputField, 'id'>> }>;
    outcomes?: Array<Pick<InputField, 'id'>>;
  };
}

/** Each kind of output by file extension, with the words a dashboard that shows it would likely use. */
const OUTPUT_KINDS: Record<string, string[]> = {
  document: ['md', 'markdown', 'txt', 'html', 'htm', 'pdf', 'docx', 'doc', 'rtf'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'],
  video: ['mp4', 'mov', 'webm', 'mkv', 'avi'],
  audio: ['mp3', 'wav', 'm4a', 'ogg', 'flac'],
  data: ['csv', 'tsv', 'json', 'jsonl', 'xlsx', 'xls', 'yaml', 'yml', 'xml'],
};

/** The kind of file an output path is (`notes/{{inputs.topic}}.md` is a document), or null when it can't tell. */
export function outputKind(path: string): string | null {
  const match = /\.([A-Za-z0-9]+)$/.exec(path.trim());
  if (!match) return null;
  const extension = match[1]!.toLowerCase();
  return Object.entries(OUTPUT_KINDS).find(([, extensions]) => extensions.includes(extension))?.[0] ?? 'other';
}

export function shapeOf(pipeline: ShapeInput): DashboardShape {
  const workflows = pipeline.workflows?.length
    ? pipeline.workflows
    : pipeline.steps.length > 0
      ? [{ id: 'default', title: 'default', kind: 'steps' as const, outputs: [], steps: pipeline.steps }]
      : [];
  const outputs = new Set<string>();
  const paths = [...pipeline.steps.flatMap((step) => step.outputs), ...workflows.flatMap((workflow) => [...workflow.outputs, ...workflow.steps.flatMap((step) => step.outputs)])];
  for (const path of paths) {
    const kind = outputKind(path);
    if (kind) outputs.add(kind);
  }
  return {
    version: 1,
    collections: (pipeline.declares.collections ?? []).map((collection) => ({ name: collection.name, title: collection.title, fields: collection.fields.map((field) => field.id) })),
    workflows: workflows.map((workflow) => ({ id: workflow.id, title: workflow.title, steps: workflow.kind === 'free' ? [] : workflow.steps.map((step) => step.id) })),
    outputs: [...outputs].sort(),
    outcomes: (pipeline.declares.outcomes ?? []).map((field) => field.id),
  };
}

/** Whether the source shows an output kind: it names one of the kind's extensions or the kind itself. */
function showsKind(source: string, kind: string): boolean {
  return names(source, kind) || (OUTPUT_KINDS[kind] ?? []).some((extension) => source.toLowerCase().includes(`.${extension}`));
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item) => b.includes(item));

/**
 * What changed since the snapshot that the dashboard's source (every file under `dashboard/`, joined) doesn't show:
 * - a new collection, workflow, output kind or outcome field the source doesn't name;
 * - a new field of a collection the source doesn't name;
 * - a workflow the source names whose steps changed (one split, added or removed; a new order alone doesn't count).
 */
export function shapeSignals(before: DashboardShape, after: DashboardShape, source: string): Detected[] {
  const found: Detected[] = [];
  for (const collection of after.collections) {
    const old = before.collections.find((item) => item.name === collection.name);
    if (!old) {
      if (names(source, collection.name)) continue;
      found.push(
        detected(
          'shape',
          `shape:collection:${collection.name}`,
          `The new collection "${collection.title}" (${collection.name}) isn't on any page.`,
          [`Fields: ${collection.fields.join(', ') || 'none'}`],
          shortHash(collection.fields.join('\n')),
        ),
      );
      continue;
    }
    for (const field of collection.fields.filter((id) => !old.fields.includes(id))) {
      if (names(source, field)) continue;
      found.push(
        detected('shape', `shape:field:${collection.name}.${field}`, `The collection "${collection.title}" gained the field ${field}, which no page shows.`, [`Fields now: ${collection.fields.join(', ')}`], field),
      );
    }
  }
  for (const workflow of after.workflows) {
    const old = before.workflows.find((item) => item.id === workflow.id);
    if (!old) {
      if (names(source, workflow.id)) continue;
      found.push(
        detected(
          'shape',
          `shape:workflow:${workflow.id}`,
          `The new workflow "${workflow.title}" (${workflow.id}) can't be started from the dashboard.`,
          workflow.steps.length > 0 ? [`Steps: ${workflow.steps.join(' → ')}`] : ['A free workflow: an orchestrator agent runs it.'],
          shortHash(workflow.steps.join('\n')),
        ),
      );
      continue;
    }
    if (same(old.steps, workflow.steps) || !names(source, workflow.id)) continue;
    const hash = shortHash(workflow.steps.join('\n'));
    found.push(
      detected(
        'shape',
        `shape:steps:${workflow.id}:${hash}`,
        `The steps of "${workflow.title}" changed, and the dashboard shows that workflow.`,
        [`Before: ${old.steps.join(' → ') || 'none'}`, `Now: ${workflow.steps.join(' → ') || 'none'}`],
        hash,
      ),
    );
  }
  for (const kind of after.outputs.filter((item) => !before.outputs.includes(item))) {
    if (showsKind(source, kind)) continue;
    found.push(detected('shape', `shape:output:${kind}`, `Steps now write ${kind} files, which no page shows.`, [`New output kind: ${kind}`], kind));
  }
  for (const field of after.outcomes.filter((item) => !before.outcomes.includes(item))) {
    if (names(source, field)) continue;
    found.push(detected('shape', `shape:outcome:${field}`, `The new outcome field ${field} isn't on any page.`, [`Outcome field: ${field}`], field));
  }
  return found;
}
