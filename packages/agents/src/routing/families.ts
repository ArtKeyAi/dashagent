/**
 * Model families, efforts and name cues, shared by the adapters' catalogs and the router. The family vocabulary is
 * OpenCode's catalog's (`claude-sonnet`, `gpt-luna`, `gemini`, `gemini-flash`), so one model reads the same on every
 * agent: Claude Code's `sonnet`, Antigravity's `claude-sonnet-5-5-high` and Copilot's `claude-sonnet-5.5`.
 */

/** Reasoning-effort words, lowest first. */
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

/**
 * Before M6f, Codex ids ended `@<effort>` and Antigravity ids with a thinking level (`-low` … `-xhigh`), one entry per
 * level. Models are listed once now, but saved picks, tiers and suite hints may still carry such ids.
 */
const EFFORT_SUFFIX = /^(.+?)(?:@(\w+)|-(low|medium|high|xhigh))$/;

/** A model id's base and its effort, if the id carries one. */
export function splitEffort(id: string): { base: string; effort: string | null } {
  const match = EFFORT_SUFFIX.exec(id);
  if (!match?.[1]) return { base: id, effort: null };
  return { base: match[1], effort: (match[2] ?? match[3] ?? '').toLowerCase() || null };
}

/** Where an effort sits, lowest first. No effort counts as medium. */
export function effortRank(effort: string | null): number {
  const rank = EFFORTS.indexOf(effort ?? 'medium');
  return rank === -1 ? EFFORTS.indexOf('medium') : rank;
}

// Words that name a release, not a family: `claude-opus-4.8-fast` and `seaglass-alpha-free` keep their family.
const NOT_FAMILY = new Set(['free', 'preview', 'latest', 'fast', 'beta', 'exp']);

// Gemini 4's named models share the catalog family `gemini` (OpenCode's catalog, 2026-11-27).
const ALIASES: Record<string, string> = {
  'gemini-neon': 'gemini',
  'gemini-carbon': 'gemini',
  'gemini-argon': 'gemini',
  'gemini-hydrogen': 'gemini',
};

/**
 * A family from a model id, for agents whose catalog has none: the last path part, without `:free`, an effort,
 * version numbers or release words. `gpt-6.1-sol@high` → `gpt-sol`, `claude-haiku-4-5-20251001` → `claude-haiku`.
 */
export function familyFromId(id: string): string {
  const last = (id.slice(id.lastIndexOf('/') + 1).split(':')[0] ?? '').toLowerCase();
  const base = splitEffort(last).base;
  const family = base
    .split(/[-_.\s]+/)
    .filter((token) => token && !/^v?\d/.test(token) && !NOT_FAMILY.has(token))
    .join('-');
  return ALIASES[family] ?? (family || base);
}

/** Lowercase words of a text: `gpt-6-luna` → gpt, 6, luna. Tokens, so "gemini" never reads as "mini". */
export function tokens(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

const FAST_CUES = new Set(['flash', 'mini', 'haiku', 'luna', 'air', 'small', 'nano', 'lite', 'lightning']);
const STRONG_CUES = new Set(['opus', 'astra', 'pro', 'max', 'large']);

/** 1 or 3 when a family or id names a fast or a strong model; null for neither, or both (`gpt-6-luna-pro`). */
export function cueStrength(text: string): 1 | 3 | null {
  const words = tokens(text);
  const fast = words.some((word) => FAST_CUES.has(word));
  const strong = words.some((word) => STRONG_CUES.has(word));
  return fast === strong ? null : fast ? 1 : 3;
}

/** A model's name key, for matching one model across agents: `claude-sonnet-5.5` and `claude-sonnet-5-5` agree. */
export function nameKey(id: string): string {
  const last = id.slice(id.lastIndexOf('/') + 1).split(':')[0] ?? '';
  return tokens(splitEffort(last).base).join('-');
}

/** The version in a model's id or name (`5.5` from `claude-sonnet-5-5`, `Sonnet 5.5`), without dates. */
export function versionOf(text: string): string {
  return (splitEffort(text).base.replace(/\([^)]*\)/g, '').match(/\d+/g) ?? []).filter((part) => part.length < 6).join('.');
}
