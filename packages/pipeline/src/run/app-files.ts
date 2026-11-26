import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InputField, InputValue, InputValues } from '@dashagent/types';
import { Document, isMap, parseDocument } from 'yaml';
import { LEARNED_RULES_FILE, PREFERENCES_FILE } from '../declares';
import { setTopLevelBlock } from '../edit/yaml';
import { checkInputs } from '../inputs';
import { parseRules, rulesForPrompt } from '../learn/rules';

/**
 * The app's own files in a pipeline folder (M5): `rules.md` (learned rules) and `preferences.md` ("Your preferences":
 * the parameter values in its front matter, plain sentences in its body). Every step, coordinator, task and chat gets
 * both, after `AGENTS.md`.
 */

export interface AppFiles {
  /** `rules.md`, trimmed; null when it's missing or empty. */
  rules: string | null;
  /** `preferences.md`, or null when it's missing. */
  preferences: { body: string; values: Record<string, unknown> } | null;
}

export const NO_APP_FILES: AppFiles = { rules: null, preferences: null };

const FRONT_MATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

/** Splits a Markdown file into its YAML front matter (null when it has none) and the rest, byte for byte. */
export function splitFrontMatter(text: string): { yaml: string | null; body: string } {
  const source = text.replace(/^﻿/, '');
  const match = FRONT_MATTER.exec(source);
  return match ? { yaml: match[1] ?? '', body: source.slice(match[0].length) } : { yaml: null, body: source };
}

/** The front matter's top-level keys, as written. Anything that isn't a YAML map reads as none. */
function frontMatterValues(yaml: string | null): Record<string, unknown> {
  if (yaml === null) return {};
  const doc = parseDocument(yaml);
  if (doc.errors.length > 0 || !isMap(doc.contents)) return {};
  return doc.toJS() as Record<string, unknown>;
}

function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

/** Reads `rules.md` and `preferences.md` from a pipeline folder. Small files, read at each session start. */
export function readAppFiles(folder: string): AppFiles {
  const rules = readText(join(folder, LEARNED_RULES_FILE))?.replace(/^﻿/, '').trim() || null;
  const preferences = readText(join(folder, PREFERENCES_FILE));
  if (preferences === null) return { rules, preferences: null };
  const { yaml, body } = splitFrontMatter(preferences);
  return { rules, preferences: { body: body.trim(), values: frontMatterValues(yaml) } };
}

const isInputValue = (value: unknown): value is InputValue =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

/** Each parameter's value from the front matter, checked against its field; its default when missing or invalid. */
export function parameterValues(fields: InputField[], written: Record<string, unknown>): InputValues {
  const values: InputValues = {};
  for (const field of fields) {
    const given = Object.hasOwn(written, field.id) ? written[field.id] : undefined;
    const checked = checkInputs([{ ...field, required: false }], isInputValue(given) ? { [field.id]: given } : {});
    const value = checked.ok ? checked.values[field.id] : field.default;
    if (value !== undefined && value !== null) values[field.id] = value;
  }
  return values;
}

/**
 * `preferences.md` with these values written into its front matter (created when missing). Other front-matter keys
 * and the body stay as they are; a front matter that isn't a YAML map is replaced. With nothing to hold (no
 * parameters, no other keys), there is no front matter at all.
 */
export function withParameterValues(text: string, values: InputValues): string {
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const { yaml, body } = splitFrontMatter(text);
  const parsed = yaml === null ? null : parseDocument(yaml);
  const doc = parsed && parsed.errors.length === 0 && (parsed.contents === null || isMap(parsed.contents)) ? parsed : new Document({});
  for (const [id, value] of Object.entries(values)) doc.set(id, value);
  if (!isMap(doc.contents) || doc.contents.items.length === 0) return `${bom}${body}`;
  return `${bom}---\n${doc.toString()}---\n${body}`;
}

const formatValue = (value: InputValue) => (typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value));

/**
 * The prompt sections for the app's files: learned rules, then preferences with the parameter values. Empty ones are
 * left out. Only `rules.md`'s rules and notes go in (M6), never its heading or Create's intro line.
 */
export function appFileSections(files: AppFiles | undefined, parameters: InputField[]): string[] {
  if (!files) return [];
  const sections: string[] = [];
  const rules = files.rules ? rulesForPrompt(parseRules(files.rules)) : '';
  if (rules) sections.push(`## Learned rules (rules.md)\n\nFollow these rules, learned from the user's feedback.\n\n${rules}`);
  if (files.preferences) {
    const values = parameterValues(parameters, files.preferences.values);
    const lines = parameters.flatMap((field) => {
      const value = values[field.id];
      return value === undefined || value === '' ? [] : [`- ${field.title}: ${formatValue(value)}`];
    });
    const parts = [files.preferences.body, lines.length > 0 ? `Current settings:\n${lines.join('\n')}` : ''].filter(Boolean);
    if (parts.length > 0) sections.push(`## The user's preferences (preferences.md)\n\n${parts.join('\n\n')}`);
  }
  return sections;
}

/**
 * `pipeline.yaml`'s text with its `parameters:` replaced (removed when there are none). Only that block is written
 * (`setTopLevelBlock`): every other byte stays as the author wrote it.
 */
export function withManifestParameters(text: string, parameters: Record<string, unknown>): string {
  return setTopLevelBlock(text, 'parameters', Object.keys(parameters).length > 0 ? parameters : undefined);
}
