import type { Extension } from '@codemirror/state';
import type { LanguageId } from './ops';

/**
 * Each mode is its own chunk, loaded the first time a file of that kind opens (Markdown alone is about 70 kB gzip,
 * because it brings HTML, CSS and JavaScript for fenced code). Loaded modes are kept.
 */
const loaded = new Map<LanguageId, Promise<Extension>>();

export function loadLanguage(id: LanguageId): Promise<Extension> {
  let found = loaded.get(id);
  if (!found) {
    found = load(id);
    loaded.set(id, found);
    found.catch(() => loaded.delete(id));
  }
  return found;
}

async function load(id: LanguageId): Promise<Extension> {
  switch (id) {
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml();
    case 'markdown':
      return (await import('@codemirror/lang-markdown')).markdown();
    case 'json':
      return (await import('@codemirror/lang-json')).json();
    case 'javascript':
    case 'jsx':
    case 'typescript':
    case 'tsx': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ jsx: id === 'jsx' || id === 'tsx', typescript: id === 'typescript' || id === 'tsx' });
    }
    case 'python':
      return (await import('@codemirror/lang-python')).python();
    case 'shell': {
      const [{ StreamLanguage }, { shell }] = await Promise.all([import('@codemirror/language'), import('@codemirror/legacy-modes/mode/shell')]);
      return StreamLanguage.define(shell);
    }
  }
}
