import { parse } from 'yaml';
import { isRecord } from './files';

/** Markdown with YAML frontmatter (agents, skills, commands). Lenient: a broken block reads as no frontmatter. */
export interface Markdown {
  data: Record<string, unknown>;
  body: string;
  /** Set when the frontmatter block didn't parse. */
  error: string | null;
  /** True when it parsed only with its plain values quoted (`description: Use it: when\u2026`, as real plugins write). */
  loose?: boolean;
}

export function parseMarkdown(text: string): Markdown {
  const normalized = text.replace(/^\ufeff/, '').replaceAll('\r\n', '\n');
  const match = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(normalized);
  if (!match) return { data: {}, body: normalized.trim(), error: null };
  const body = normalized.slice(match[0].length).trim();
  const yaml = match[1] ?? '';
  try {
    const value: unknown = parse(yaml, { prettyErrors: false });
    return { data: isRecord(value) ? value : {}, body, error: null };
  } catch (error) {
    try {
      const value: unknown = parse(quotePlainValues(yaml), { prettyErrors: false });
      if (isRecord(value)) return { data: value, body, error: null, loose: true };
    } catch {
      // Still broken: report the first error.
    }
    return { data: {}, body, error: (error as Error).message.split('\n')[0] ?? 'Invalid frontmatter.' };
  }
}

/** Top-level `key: value` lines whose plain value holds `: ` or ` #`, with the value double-quoted. */
function quotePlainValues(yaml: string): string {
  return yaml.replace(/^([A-Za-z_][\w-]*):[ \t]+(?![\s"'[{|>&*!])(.*?)[ \t]*$/gm, (line, key: string, value: string) =>
    /: |:$| #/.test(value) ? `${key}: ${JSON.stringify(value)}` : line,
  );
}

/** Parses YAML leniently: null when it isn't valid. */
export function parseYaml(text: string): unknown {
  try {
    return parse(text.replace(/^\ufeff/, ''), { prettyErrors: false });
  } catch {
    return null;
  }
}

/** Inline shell a command or skill runs before its prompt: `` !`cmd` `` and ```` ```! ```` blocks. */
export function inlineShell(markdown: string): string[] {
  const commands: string[] = [];
  for (const match of markdown.matchAll(/(?:^|[^\\`])!`([^`\n]+)`/g)) commands.push(match[1]!.trim());
  for (const match of markdown.matchAll(/^```!\s*\n([\s\S]*?)\n```/gm)) commands.push(match[1]!.trim());
  return commands;
}
