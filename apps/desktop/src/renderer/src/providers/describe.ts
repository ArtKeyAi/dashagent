import type { ProviderInfo, ProviderKind, Tier } from '@dashagent/types';
import { plural, type StatusTone } from '@dashagent/ui';

/** How the model providers read (M6f). Wording only: every state comes from `providers.list`. */

/** The one action that moves a provider forward. */
export type ProviderAction = 'connect' | 'setUp' | 'edit' | 'changeKey';

export const providerActionLabel: Record<ProviderAction, string> = {
  connect: 'Connect',
  setUp: 'Set up',
  edit: 'Edit',
  changeKey: 'Change key',
};

export interface ProviderDisplay {
  tone: StatusTone;
  label: string;
  /** Under the status: the key it uses, or why a server that isn't set up can't be reached. */
  detail: string | null;
  /** A failure of something the user set up: shown under the row, with the red dot. */
  problem: string | null;
  action: ProviderAction | null;
  /** A row's action is quiet (ghost), so a long list of options stays calm; fixing a failure is a secondary button. */
  quiet: boolean;
}

/** The user set it up: a custom endpoint, or a preset or local server with a key, models or a connection. */
export const isSetUp = (provider: ProviderInfo) =>
  provider.kind === 'custom' || provider.connected || provider.keyName !== null || provider.endpointModels.length > 0;

/** A row's status, its detail and its one action, in precedence order. */
export function describeProvider(provider: ProviderInfo): ProviderDisplay {
  const preset = provider.kind === 'preset';
  if (provider.error && isSetUp(provider)) {
    return {
      tone: 'failed',
      label: preset ? 'Couldn’t connect' : 'Couldn’t reach it',
      detail: provider.keyName,
      problem: provider.error,
      action: preset ? 'changeKey' : 'edit',
      quiet: false,
    };
  }
  if (provider.connected) {
    const count = provider.models.length;
    return {
      tone: 'running',
      label: count > 0 ? `Connected · ${plural(count, 'model', 'models')}` : 'Connected · no models yet',
      detail: provider.keyName,
      problem: null,
      action: preset ? null : 'edit',
      quiet: true,
    };
  }
  if (provider.kind === 'local') {
    // A server the user never set up isn't a failure: "Not running" says why it can't be set up yet.
    return { tone: 'idle', label: provider.error ? 'Not running' : 'Not set up', detail: provider.error, problem: null, action: 'setUp', quiet: true };
  }
  return { tone: 'idle', label: 'Not connected', detail: null, problem: null, action: preset ? 'connect' : 'edit', quiet: true };
}

export const groupOrder: ProviderKind[] = ['local', 'preset', 'custom'];

export const groupLabel: Record<ProviderKind, string> = {
  local: 'On this computer',
  preset: 'Providers',
  custom: 'Your endpoints',
};

/** Every word in the query is in the provider's name, description, id or address. */
export function matches(provider: ProviderInfo, query: string): boolean {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [provider.name, provider.description ?? '', provider.id, provider.baseUrl ?? ''].join(' ').toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}

/** "localhost:11434/v1": an address without its scheme, for a row's meta line. */
export function shortUrl(url: string | null): string | null {
  if (!url) return null;
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

/** A strength in the user's words (their decision: a strength makes a model used automatically). */
export const strengthOptions: Array<{ value: Tier | 'none'; label: string; hint: string }> = [
  { value: 'fast', label: 'Fast', hint: 'Used automatically for quick, simple work' },
  { value: 'standard', label: 'Standard', hint: 'Used automatically for most work' },
  { value: 'strong', label: 'Strong', hint: 'Used automatically for the hardest work' },
  { value: 'none', label: 'Only when picked', hint: 'Runs only where you pick it' },
];
