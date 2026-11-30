import { z } from 'zod';
import type { ModelInfo } from '@dashagent/types';

/**
 * Models over ACP. A session lists concrete models (`gemini-3.8-flash-low`), but selects one through
 * two config options: the model family (`gemini-3.8-flash`) and its thinking level (`low`). M6f: the app lists each
 * family once, with the levels the session lists for it as its `efforts`. agy's levels are `low`, `medium`, `high` and
 * `xhigh` (shown as Low, Medium, High and Extra), the same words Claude Code and Codex use, so they pass through as is.
 */

const ConfigOption = z.object({
  id: z.string(),
  category: z.string().nullish(),
  currentValue: z.unknown(),
  options: z.array(z.unknown()).nullish().catch(null),
});
type ConfigOption = z.infer<typeof ConfigOption>;
const Choice = z.object({ value: z.string(), name: z.string().nullish() });
const Group = z.object({ options: z.array(z.unknown()) });

export interface ConfigWrite {
  configId: string;
  value: string;
}

/** The config options from a session reply. Entries that don't parse are skipped. */
export function readConfig(value: unknown): ConfigOption[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const parsed = ConfigOption.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

function choiceList(option: ConfigOption): Array<z.infer<typeof Choice>> {
  return (option.options ?? []).flatMap((item) => {
    const choice = Choice.safeParse(item);
    if (choice.success) return [choice.data];
    const group = Group.safeParse(item);
    return group.success ? group.data.options.flatMap((inner) => Choice.safeParse(inner).data ?? []) : [];
  });
}

const choices = (option: ConfigOption): string[] => choiceList(option).map((choice) => choice.value);

const find = (config: ConfigOption[], name: string) => config.find((option) => option.category === name || option.id === name);

/**
 * The config writes that select `modelId` at `effort`, in order, or null if the session doesn't offer them. The id is
 * a family; an id from before M6f is a family and a level (`gemini-4-neon-high`), and `effort` wins over that level.
 * Without either level, the family runs at the level the session gives it.
 */
export function modelWrites(config: ConfigOption[], modelId: string, effort?: string | null): ConfigWrite[] | null {
  const model = find(config, 'model');
  if (!model) return null;
  const families = choices(model);
  const level = find(config, 'thought_level');
  const family = families.includes(modelId)
    ? modelId
    : families.filter((name) => modelId.startsWith(`${name}-`)).sort((a, b) => b.length - a.length)[0];
  if (!family) return null;
  const thought = effort ?? (family === modelId ? null : modelId.slice(family.length + 1));
  if (!thought) return [{ configId: model.id, value: family }];
  if (!level || !choices(level).includes(thought)) return null;
  return [
    { configId: model.id, value: family },
    { configId: level.id, value: thought },
  ];
}

/** True when the session's current config shows every write. */
export function configShows(config: ConfigOption[], writes: ConfigWrite[]): boolean {
  return writes.every((write) => config.find((option) => option.id === write.configId)?.currentValue === write.value);
}

const AvailableModel = z.object({ modelId: z.string(), name: z.string().nullish(), description: z.string().nullish() });

/**
 * The models a `session/new` reply lists, one per family of its `model` option, named as that option names it, with
 * the thinking levels listed for it (`gemini-4-neon-low` … `-xhigh`) as `efforts`, weakest first. A family with no
 * levels (`gpt-oss-120b-medium`, the Orchestrators) has none. Without the options, the concrete models as listed.
 */
export function toModelInfo(reply: unknown): ModelInfo[] {
  const raw = (reply as { models?: { availableModels?: unknown } } | null)?.models?.availableModels;
  const listed = (Array.isArray(raw) ? raw : []).flatMap((item) => {
    const parsed = AvailableModel.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  const config = readConfig((reply as { configOptions?: unknown } | null)?.configOptions);
  const model = find(config, 'model');
  const level = find(config, 'thought_level');
  if (!model) return listed.map((item) => ({ id: item.modelId, label: item.name ?? item.modelId, description: item.description ?? null }));
  const ids = new Set(listed.map((item) => item.modelId));
  const levels = level ? choices(level) : [];
  return choiceList(model).flatMap((family): ModelInfo[] => {
    const efforts = levels.filter((value) => ids.has(`${family.value}-${value}`));
    if (!efforts.length && !ids.has(family.value)) return [];
    return [{ id: family.value, label: family.name ?? family.value, description: null, ...(efforts.length ? { efforts } : {}) }];
  });
}
