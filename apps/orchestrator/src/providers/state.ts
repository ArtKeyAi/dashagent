import { PROVIDER_PRESETS, type ProviderPreset } from '@dashagent/agents';
import type { AgentInfo, ProviderInfo, ProvidersState } from '@dashagent/types';
import type { SavedProvider } from '../settings';
import { CUSTOM_PREFIX } from './saved';

export interface StateInput {
  saved: SavedProvider[];
  /** Whether the engine is downloaded. */
  installed: boolean;
  /** The engine as the registry last checked it (agent `opencode`), or null before its first check. */
  engine: AgentInfo | null;
  /** Why the last download failed; null when fine. */
  downloadError: string | null;
  /** Why each local or custom provider couldn't be reached, from the last check; absent or null when fine. */
  unreachable: Map<string, string | null>;
  /** The names of the keys stored in the keychain. */
  storedKeys: Set<string>;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

const missingKey = (keyName: string) => `The key ${keyName} isn't stored any more. Add it again in Keys, or connect another.`;

/**
 * What the Model providers page and the chat see: local servers first, then presets (connected ones first, each group
 * in the table's order), then the user's custom providers in the order they were added.
 */
export function providersState({ saved, installed, engine, downloadError, unreachable, storedKeys }: StateInput): ProvidersState {
  const find = (id: string) => saved.find((item) => item.id === id);
  const modelsOf = (id: string) => (engine?.models ?? []).filter((model) => model.provider === id);
  const keyError = (item: SavedProvider | undefined) => (item?.keyName && !storedKeys.has(item.keyName) ? missingKey(item.keyName) : null);

  const fromPreset = (preset: ProviderPreset): ProviderInfo => {
    const item = find(preset.id);
    const isLocal = preset.kind === 'local';
    return {
      id: preset.id,
      name: preset.name,
      kind: preset.kind,
      description: preset.description,
      baseUrl: isLocal ? (item?.baseUrl ?? preset.baseUrl) : null,
      needsKey: !isLocal,
      keyUrl: preset.keyUrl,
      keyName: item?.keyName ?? null,
      connected: !!item,
      models: item ? modelsOf(preset.id) : [],
      endpointModels: isLocal ? (item?.models ?? []) : [],
      error: item ? (keyError(item) ?? unreachable.get(preset.id) ?? null) : null,
    };
  };

  const local = PROVIDER_PRESETS.filter((preset) => preset.kind === 'local').map(fromPreset);
  const presets = PROVIDER_PRESETS.filter((preset) => preset.kind === 'preset').map(fromPreset);
  const custom = saved
    .filter((item) => item.id.startsWith(CUSTOM_PREFIX))
    .map(
      (item): ProviderInfo => ({
        id: item.id,
        name: item.name ?? item.id,
        kind: 'custom',
        description: item.baseUrl ? hostOf(item.baseUrl) : null,
        baseUrl: item.baseUrl ?? null,
        needsKey: item.keyName !== null,
        keyUrl: null,
        keyName: item.keyName,
        connected: true,
        models: modelsOf(item.id),
        endpointModels: item.models ?? [],
        error: keyError(item) ?? unreachable.get(item.id) ?? null,
      }),
    );
  return {
    engine: { installed, error: downloadError ?? engine?.error ?? null },
    providers: [...local, ...presets.filter((item) => item.connected), ...presets.filter((item) => !item.connected), ...custom],
  };
}
