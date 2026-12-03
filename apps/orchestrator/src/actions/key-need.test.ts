import { describe, expect, it } from 'vitest';
import type { SetupFile } from '../suites/setup';
import { keyNamedIn, keyNeedOf, linkIn, missingNeed } from './key-need';

/** Which key an action run needed: the check before it runs, the fallback after a script fails, and what the app shows. */

const keys = [
  { name: 'AHREFS_API_KEY', title: 'Ahrefs API key', description: 'Free. Unlocks Domain Rating. It uses no API units.', required: false },
  { name: 'SMTP_PASSWORD', title: 'Mail password', description: null, required: false },
];
const setup = (bound: Record<string, string> = {}): SetupFile => ({ version: 1, values: {}, keys: bound });

describe('the key an action needs', () => {
  it('names the first key under needs that is unlinked or linked to a key no longer stored', () => {
    expect(missingNeed({ needs: ['AHREFS_API_KEY'] }, setup(), [])).toBe('AHREFS_API_KEY');
    expect(missingNeed({ needs: ['AHREFS_API_KEY'] }, setup({ AHREFS_API_KEY: 'AHREFS_API_KEY' }), [])).toBe('AHREFS_API_KEY');
    expect(missingNeed({ needs: ['AHREFS_API_KEY'] }, setup({ AHREFS_API_KEY: 'AHREFS_API_KEY' }), ['AHREFS_API_KEY'])).toBeNull();
    expect(missingNeed({ needs: [] }, setup(), [])).toBeNull();
  });

  it("finds the key a script's own failure names, by title or name, but never blames one it had", () => {
    const unset = () => true;
    expect(keyNamedIn('Connect your free Ahrefs API key first (Connect, "Ahrefs API key"): Domain Rating needs it.', keys, unset)).toBe('AHREFS_API_KEY');
    expect(keyNamedIn('SMTP_PASSWORD is empty.', keys, unset)).toBe('SMTP_PASSWORD');
    expect(keyNamedIn('Ahrefs answered 401: the key was rejected.', keys, unset)).toBeNull();
    expect(keyNamedIn('Connect your free Ahrefs API key first.', keys, (name) => name !== 'AHREFS_API_KEY')).toBeNull();
  });

  it("carries the key's title, description, help link, state and the actions that need it", () => {
    const suite = {
      declares: { keys: [{ ...keys[0]!, description: 'Free. In Ahrefs, Account settings, API keys (https://ahrefs.com/api).' }] },
      actions: [
        { name: 'check-dr', title: 'Check DR', needs: [] },
        { name: 'audit', title: 'Audit', needs: ['AHREFS_API_KEY'] },
      ],
    } as unknown as Parameters<typeof keyNeedOf>[0];
    expect(keyNeedOf(suite, 'AHREFS_API_KEY', setup({ AHREFS_API_KEY: 'AHREFS_API_KEY_2' }), [], 'check-dr')).toEqual({
      name: 'AHREFS_API_KEY',
      title: 'Ahrefs API key',
      description: 'Free. In Ahrefs, Account settings, API keys (https://ahrefs.com/api).',
      link: 'https://ahrefs.com/api',
      state: 'notStored',
      boundTo: 'AHREFS_API_KEY_2',
      actions: [
        { name: 'check-dr', title: 'Check DR' },
        { name: 'audit', title: 'Audit' },
      ],
    });
    expect(keyNeedOf(suite, 'GONE_KEY', setup(), [], null)).toBeNull();
    expect(linkIn('No link here.')).toBeNull();
    // An example of the value isn't where to get one.
    expect(linkIn('Your WordPress site, such as https://example.com, for publishing posts.')).toBeNull();
    expect(linkIn("The images API's base address, such as https://api.openai.com/v1. Leave empty for OpenAI's.")).toBeNull();
    expect(linkIn('Free stock footage. Get a free key at https://www.pexels.com/api/.')).toBe('https://www.pexels.com/api/');
  });
});
