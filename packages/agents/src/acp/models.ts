import { z } from 'zod';
import type { ModelInfo } from '@dashagent/types';

/**
 * Models over ACP. A session lists concrete models (`gemini-3.8-flash-low`), but selects one through
 * two config options: the model family (`gemini-3.8-flash`) and its thinking level (`low`).
 */

const ConfigOption = z.object({
  id: z.string(),
  category: z.string().nullish(),
  currentValue: z.unknown(),
  options: z.array(z.unknown()).nullish().catch(null),
});
type ConfigOption = z.infer<typeof ConfigOption>;
const Choice = z.object({ value: z.string() });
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

function choices(option: ConfigOption): string[] {
  return (option.options ?? []).flatMap((item) => {
    const choice = Choice.safeParse(item);
    if (choice.success) return [choice.data.value];
    const group = Group.safeParse(item);
    return group.success ? group.data.options.flatMap((inner) => Choice.safeParse(inner).data?.value ?? []) : [];
  });
}

const find = (config: ConfigOption[], name: string) => config.find((option) => option.category === name || option.id === name);

/** The config writes that select `modelId`, in order, or null if the session doesn't offer it. */
export function modelWrites(config: ConfigOption[], modelId: string): ConfigWrite[] | null {
  const model = find(config, 'model');
  if (!model) return null;
  const families = choices(model);
  if (families.includes(modelId)) return [{ configId: model.id, value: modelId }];
  const level = find(config, 'thought_level');
  const family = families.filter((name) => modelId.startsWith(`${name}-`)).sort((a, b) => b.length - a.length)[0];
  if (!family || !level) return null;
  return [
    { configId: model.id, value: family },
    { configId: level.id, value: modelId.slice(family.length + 1) },
  ];
}

/** True when the session's current config shows every write. */
export function configShows(config: ConfigOption[], writes: ConfigWrite[]): boolean {
  return writes.every((write) => config.find((option) => option.id === write.configId)?.currentValue === write.value);
}

const AvailableModel = z.object({ modelId: z.string(), name: z.string().nullish(), description: z.string().nullish() });

/** The concrete models a `session/new` reply lists. */
export function toModelInfo(reply: unknown): ModelInfo[] {
  const models = (reply as { models?: { availableModels?: unknown } } | null)?.models?.availableModels;
  return (Array.isArray(models) ? models : []).flatMap((item) => {
    const parsed = AvailableModel.safeParse(item);
    return parsed.success ? [{ id: parsed.data.modelId, label: parsed.data.name ?? parsed.data.modelId, description: parsed.data.description ?? null }] : [];
  });
}
