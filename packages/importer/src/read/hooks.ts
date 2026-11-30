import { asString, isRecord } from '../files';
import {
  addDomainsFromText,
  addReferencedFiles,
  addScript,
  addToolsFromCommand,
  note,
  type Bag,
} from './collect';
import { rewriteVars } from './mcp';

/**
 * Hooks from Claude plugins (`hooks/hooks.json`), Codex plugins and projects (`.codex/hooks.json`, `[hooks]`), and a
 * Claude project's `.claude/settings.json`, normalized to Claude's format with `${CLAUDE_PLUGIN_ROOT}`. Only command
 * handlers are kept; the others are listed and noted. Hooks never run during an import.
 */

export const HOOKS_RUN_NOTE =
  'Hooks run on Claude Code and Codex, without asking, in every permission mode. They don\'t run on Antigravity or your model providers.';

/** Reads `{hooks: {Event: [...]}}` or a bare `{Event: [...]}` map. `kind` says where it came from, for the review. */
export function addHooks(bag: Bag, value: unknown, file: string, kind: 'plugin hook' | 'project hook'): void {
  if (!isRecord(value)) return;
  bag.handled.add(file);
  const map = isRecord(value.hooks) ? value.hooks : value;
  for (const module of Array.isArray(value.modules) ? value.modules : []) {
    if (typeof module === 'string') {
      addScript(bag, { path: file, kind: 'plugin', runs: module, when: null, detail: 'Claude Code mod (code run inside the agent)' });
      note(bag, `${file} loads ${module} into Claude Code as a mod; mods aren't imported.`);
    }
  }
  for (const [event, groups] of Object.entries(map)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!isRecord(group)) continue;
      const matcher = asString(group.matcher);
      const handlers = Array.isArray(group.hooks) ? group.hooks : [group];
      for (const handler of handlers) {
        if (!isRecord(handler)) continue;
        const type = asString(handler.type) ?? (handler.command ? 'command' : 'unknown');
        const when = matcher ? `${event} ${matcher}` : event;
        if (type === 'command' && asString(handler.command)) {
          const command = rewriteVars(String(handler.command));
          bag.hooks.push({ event, matcher, command, timeout: typeof handler.timeout === 'number' ? handler.timeout : null, file });
          addScript(bag, { path: file, kind: 'hook', runs: command, when, detail: `${kind} (command)` });
          addToolsFromCommand(bag, command);
          addDomainsFromText(bag, command, file);
          addReferencedFiles(bag, command, 'file a hook runs', file);
        } else {
          const runs = asString(handler.url) ?? asString(handler.tool) ?? asString(handler.prompt) ?? type;
          addScript(bag, { path: file, kind: 'hook', runs, when, detail: `${kind} (${type})` });
          if (asString(handler.url)) addDomainsFromText(bag, String(handler.url), file);
          note(bag, `A ${type} hook on ${event} in ${file} isn't kept: only command hooks are.`);
        }
      }
    }
  }
}

/** `hooks` in an agent's or skill's frontmatter: listed, never kept. */
export function addFrontmatterHooks(bag: Bag, hooks: unknown, file: string): void {
  if (!isRecord(hooks)) return;
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const handler of isRecord(group) && Array.isArray(group.hooks) ? group.hooks : [group]) {
        if (!isRecord(handler)) continue;
        const runs = asString(handler.command) ?? asString(handler.url) ?? asString(handler.type) ?? 'hook';
        addScript(bag, { path: file, kind: 'hook', runs, when: event, detail: 'hook in frontmatter' });
      }
    }
  }
  note(bag, `${file} declares hooks in its frontmatter; they aren't kept.`);
}
