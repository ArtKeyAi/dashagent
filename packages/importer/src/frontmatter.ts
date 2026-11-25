import { parse } from 'yaml';
import { isRecord } from './files';

/** Markdown with YAML frontmatter (agents, skills, commands). Lenient: a broken block reads as no frontmatter. */
export interface Markdown {
  data: Record<string, unknown>;
  body: string;
  /** Set when the frontmatter block didn't parse. */
  error: string | null;
}

export function parseMarkdown(text: string): Markdown {
  const normalized = text.replace(/^\ufeff/, '').replaceAll('\r\n', '\n');
  const match = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(normalized);
  if (!match) return { data: {}, body: normalized.trim(), error: null };
  const body = normalized.slice(match[0].length).trim();
  try {
    const value: unknown = parse(match[1] ?? '', { prettyErrors: false });
    return { data: isRecord(value) ? value : {}, body, error: null };
  } catch (error) {
    return { data: {}, body, error: (error as Error).message.split('\n')[0] ?? 'Invalid frontmatter.' };
  }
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
