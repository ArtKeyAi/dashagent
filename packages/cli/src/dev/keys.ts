import { existsSync, readFileSync, statSync } from 'node:fs';
import type { Secrets } from '@dashagent/host';

/**
 * Key values for `dev` and `run`. Each declared key gets `dev-placeholder-<NAME>`, so a script can't reach a real
 * service by accident; a real value comes only from `.dashagent-dev/keys.env` (KEY=value lines), which the developer
 * writes. Every value of a secret key (all but `secret: false`), placeholder or real, and every value in keys.env is
 * kept out of the log and the frame.
 */

export interface DevKeys {
  /** Declared key name to its value. */
  values: Record<string, string>;
  /** For `scrub`: each value with its label, longest first. */
  secrets: Secrets;
  /** The declared keys that have a real value from keys.env. */
  real: string[];
}

/** Values shorter than this aren't scrubbed: they'd match all over the log. */
const MIN_SECRET = 4;

export const placeholder = (name: string) => `dev-placeholder-${name}`;

/** `KEY=value` lines; `#` comments and blank lines are skipped, and matching quotes around a value are dropped. */
export function parseKeysEnv(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const name = line.slice(0, at).trim().replace(/^export\s+/, '');
    let value = line.slice(at + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    values[name] = value;
  }
  return values;
}

/** A declared key: its name, and whether its value is secret (`secret: false` in suite.yaml shows it). */
export interface KeyName {
  name: string;
  secret?: boolean;
}

export function devKeys(declared: readonly KeyName[], written: Record<string, string>): DevKeys {
  const shown = new Set(declared.filter((key) => key.secret === false).map((key) => key.name));
  const values: Record<string, string> = {};
  const real: string[] = [];
  for (const { name } of declared) {
    const value = written[name];
    if (value) {
      values[name] = value;
      real.push(name);
    } else {
      values[name] = placeholder(name);
    }
  }
  // Values written for keys the suite doesn't declare are secrets too: they're the developer's.
  const all = new Map<string, string>();
  for (const [name, value] of [...Object.entries(written), ...Object.entries(values)]) if (value.length >= MIN_SECRET && !shown.has(name)) all.set(value, `[${name}]`);
  const secrets = [...all].map(([value, label]) => ({ value, label })).sort((a, b) => b.value.length - a.value.length);
  return { values, secrets, real };
}

/** Reads keys.env again only when it changed. */
export function keysReader(file: string): (declared: readonly KeyName[]) => DevKeys {
  let cache: { stamp: string; declared: string; keys: DevKeys } | null = null;
  return (declared) => {
    let stamp = 'none';
    try {
      if (existsSync(file)) {
        const stats = statSync(file);
        stamp = `${stats.mtimeMs}:${stats.size}`;
      }
    } catch {
      // Unreadable: placeholders.
    }
    const names = JSON.stringify(declared);
    if (cache && cache.stamp === stamp && cache.declared === names) return cache.keys;
    let written: Record<string, string> = {};
    try {
      if (stamp !== 'none') written = parseKeysEnv(readFileSync(file, 'utf8'));
    } catch {
      written = {};
    }
    cache = { stamp, declared: names, keys: devKeys(declared, written) };
    return cache.keys;
  };
}
