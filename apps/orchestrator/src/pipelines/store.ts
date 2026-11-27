import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, readFileSync, renameSync } from 'node:fs';
import { basename, join } from 'node:path';
import { WINDOWS_RESERVED } from '@dashagent/pipeline';
import { AgentId, PermissionMode, PipelineId, PipelineSettings, RunnerKind } from '@dashagent/types';
import { z } from 'zod';
import { writeJsonAtomic } from '../runs/files';
import { SourceRecord } from './source';

/** The registered pipelines, in `<data>/pipelines.json`. The pipelines themselves live in their folders. */

export const PipelineEntry = z.object({
  id: PipelineId,
  /** The pipeline's folder, an absolute real path. */
  folder: z.string(),
  settings: z.object({
    mode: PermissionMode,
    /** The user's pick; null follows the pipeline. */
    runner: RunnerKind.nullable(),
    alwaysAsk: z.boolean(),
    /** Null runs on the app's default agent. */
    agentId: AgentId.nullable(),
    /** M6b: your model picks for this pipeline, per role or for all its work. Absent: none. */
    models: PipelineSettings.shape.models,
  }),
  addedAt: z.number(),
  /** Set for an imported pipeline (M4). Optional, so registries from before M4 still load. */
  source: SourceRecord.optional(),
});
export type PipelineEntry = z.infer<typeof PipelineEntry>;

const RegistryFile = z.object({ version: z.literal(1), pipelines: z.array(PipelineEntry) });

export function openPipelineStore(dataDir: string) {
  const file = join(dataDir, 'pipelines.json');
  let entries: PipelineEntry[] = [];
  if (existsSync(file)) {
    const result = RegistryFile.safeParse(safeJson(readFileSync(file, 'utf8')));
    if (result.success) {
      entries = result.data.pipelines;
    } else {
      const aside = join(dataDir, `pipelines.invalid-${Date.now()}.json`);
      renameSync(file, aside);
      console.error(`[orchestrator] pipelines.json was invalid; kept it as ${aside} and started fresh.`);
    }
  }

  const save = () => writeJsonAtomic(file, { version: 1, pipelines: entries } satisfies z.infer<typeof RegistryFile>);

  function get(id: string): PipelineEntry {
    const entry = entries.find((item) => item.id === id);
    if (!entry) throw new Error('That pipeline is no longer in the app.');
    return entry;
  }

  return {
    list: () => entries,
    get,
    add(entry: PipelineEntry): void {
      entries = [...entries, PipelineEntry.parse(entry)];
      save();
    },
    remove(id: string): void {
      entries = entries.filter((item) => item.id !== id);
      save();
    },
    update(id: string, settings: Partial<PipelineEntry['settings']>): PipelineEntry {
      const next = PipelineEntry.parse({ ...get(id), settings: { ...get(id).settings, ...settings } });
      entries = entries.map((item) => (item.id === id ? next : item));
      save();
      return next;
    },
    setSource(id: string, source: SourceRecord): PipelineEntry {
      const next = PipelineEntry.parse({ ...get(id), source });
      entries = entries.map((item) => (item.id === id ? next : item));
      save();
      return next;
    },
  };
}

export type PipelineStore = ReturnType<typeof openPipelineStore>;

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** An 8-character id, as pipelines and runs use. */
export function shortId(taken: (id: string) => boolean = () => false): string {
  for (;;) {
    const id = [...randomBytes(8)].map((byte) => ID_CHARS[byte % ID_CHARS.length]).join('');
    if (!taken(id)) return id;
  }
}

/** A short folder name from the pipeline's name, made unique with -2, -3… */
export function folderSlug(name: string, taken: (slug: string) => boolean): string {
  const cleaned = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '');
  const base = cleaned && !WINDOWS_RESERVED.test(cleaned) ? cleaned : 'pipeline';
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const slug = `${base.slice(0, 32 - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!taken(slug)) return slug;
  }
}

/** Copies a pipeline folder, leaving out every `.git` (agents never see a repository in it). */
export function copyPipelineFolder(from: string, to: string): void {
  cpSync(from, to, {
    recursive: true,
    errorOnExist: true,
    force: false,
    filter: (source) => basename(source) !== '.git',
  });
}
