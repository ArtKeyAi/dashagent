import { HighlightStyle, defaultHighlightStyle } from '@codemirror/language';
import { EditorView } from '@codemirror/view';

/**
 * CodeMirror in DESIGN.md's tokens. Every colour is a CSS variable, so light and dark follow the app with no second
 * theme. Each base-theme colour CodeMirror ships (view, search, lint, language, autocomplete) is overridden here:
 * lavender selections, a blue active line, yellow search matches, gradient buttons and lint's red side bar would all
 * break the Only Colour Rule. The one hue left is the failed status, on a problem's underline and its tooltip dot.
 */
export const codeTheme = EditorView.theme({
  '&': { color: 'var(--fg)', backgroundColor: 'var(--bg)', fontSize: '13px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '20px' },
  '.cm-content': { caretColor: 'var(--fg)', padding: '8px 0' },
  '.cm-line': { padding: '0 12px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)', borderLeftWidth: '1.5px' },
  '.cm-selectionBackground': { background: 'var(--bg-emphasis)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { background: 'var(--selection)' },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine': { backgroundColor: 'var(--bg-subtle)' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--fg-tertiary)', border: 'none', borderRight: '1px solid var(--border)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 16px', minWidth: '44px', fontVariantNumeric: 'tabular-nums' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLineGutter': { color: 'var(--fg-secondary)' },
  '.cm-placeholder': { color: 'var(--fg-tertiary)' },
  '.cm-specialChar': { color: 'var(--fg-tertiary)' },
  '.cm-trailingSpace': { backgroundColor: 'transparent' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--bg-muted)', border: '1px solid var(--border)', color: 'var(--fg-secondary)' },
  '.cm-snippetField': { backgroundColor: 'var(--bg-emphasis)' },

  // Search, selection matches and brackets: greys, outlined so they read without a hue.
  '.cm-selectionMatch': { backgroundColor: 'var(--bg-muted)' },
  '.cm-searchMatch': { backgroundColor: 'var(--bg-emphasis)', outline: '1px solid var(--border-strong)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--selection)', outline: '1px solid var(--fg-tertiary)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--bg-emphasis)', outline: '1px solid var(--border-strong)' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent', textDecoration: 'underline wavy var(--status-failed)' },

  // The search panel, as the app's own controls.
  '.cm-panels': { backgroundColor: 'var(--bg-subtle)', color: 'var(--fg)', fontFamily: 'var(--font-sans)' },
  '.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-panel.cm-search': { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', padding: '8px 40px 8px 12px', fontSize: '12px' },
  '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--fg-secondary)', fontSize: '12px' },
  '.cm-panel.cm-search [name=close]': { top: '8px', right: '10px', color: 'var(--fg-tertiary)', fontSize: '16px', lineHeight: '24px' },
  '.cm-panel.cm-search br': { display: 'none' },
  '.cm-textfield': {
    height: '28px',
    margin: '0',
    padding: '0 8px',
    border: '1px solid var(--border-strong)',
    borderRadius: '6px',
    backgroundColor: 'var(--bg)',
    color: 'var(--fg)',
    fontFamily: 'var(--font-sans)',
    fontSize: '13px',
  },
  '.cm-button': {
    height: '28px',
    margin: '0',
    padding: '0 10px',
    border: '1px solid var(--border-strong)',
    borderRadius: '6px',
    backgroundImage: 'none',
    backgroundColor: 'var(--bg)',
    color: 'var(--fg)',
    fontFamily: 'var(--font-sans)',
    fontSize: '13px',
    fontWeight: '500',
  },
  '.cm-button:hover': { backgroundColor: 'var(--bg-muted)' },
  '.cm-button:active': { backgroundImage: 'none', backgroundColor: 'var(--bg-emphasis)' },

  // Tooltips (a problem's message): a floating layer.
  '.cm-tooltip': {
    border: '1px solid var(--border)',
    borderRadius: '8px',
    backgroundColor: 'var(--bg)',
    color: 'var(--fg)',
    boxShadow: 'var(--shadow-layer)',
  },
  '.cm-tooltip-lint': { padding: '4px' },
  '.cm-diagnostic': { padding: '4px 8px', marginLeft: '0', borderLeft: 'none', fontFamily: 'var(--font-sans)', fontSize: '12px', lineHeight: '16px' },
  '.cm-diagnostic-error, .cm-diagnostic-warning, .cm-diagnostic-info, .cm-diagnostic-hint': { borderLeft: 'none' },
  '.cm-diagnostic-error::before': {
    content: '""',
    display: 'inline-block',
    width: '8px',
    height: '8px',
    marginRight: '6px',
    borderRadius: '9999px',
    backgroundColor: 'var(--status-failed)',
    verticalAlign: '0',
  },
  '.cm-lintRange-error': {
    backgroundImage: 'none',
    textDecoration: 'underline wavy var(--status-failed)',
    textDecorationSkipInk: 'none',
    textUnderlineOffset: '4px',
  },
  '.cm-lintRange-active': { backgroundColor: 'var(--status-failed-subtle)' },
  '.cm-lintPoint-error:after': { borderBottomColor: 'var(--status-failed)' },
});

/**
 * Syntax in greys, never a rainbow: CodeMirror's default highlight style with every hue swapped for a weight or a grey
 * step (DESIGN.md's Weight Not Colour Rule). Keywords and keys are medium weight, strings secondary, comments and
 * punctuation-like meta tertiary, headings semibold; only invalid tokens keep a hue, the failed one.
 */
const greys: Record<string, Record<string, string>> = {
  '#708': { color: 'var(--fg)', fontWeight: '500' }, // keywords
  '#219': { color: 'var(--fg)' }, // atoms, booleans, urls
  '#164': { color: 'var(--fg)' }, // literals, numbers
  '#a11': { color: 'var(--fg-secondary)' }, // strings
  '#e40': { color: 'var(--fg-secondary)' }, // regexps, escapes
  '#00f': { color: 'var(--fg)' }, // definitions
  '#30a': { color: 'var(--fg)' },
  '#085': { color: 'var(--fg)' }, // types
  '#167': { color: 'var(--fg)' }, // classes
  '#256': { color: 'var(--fg)' },
  '#00c': { color: 'var(--fg)', fontWeight: '500' }, // property definitions: YAML and JSON keys
  '#940': { color: 'var(--fg-tertiary)', fontStyle: 'italic' }, // comments
  '#f00': { color: 'var(--status-failed)' }, // invalid
  '#404740': { color: 'var(--fg-tertiary)' }, // meta
};

export const codeHighlight = HighlightStyle.define(
  defaultHighlightStyle.specs.map(({ color, ...spec }) => {
    // The heading is bold and underlined; a heading carries its own weight, so the underline goes.
    if (spec.fontWeight === 'bold' && spec.textDecoration === 'underline') return { ...spec, textDecoration: 'none', fontWeight: '600' };
    if (spec.fontWeight === 'bold') return { ...spec, fontWeight: '600' };
    return typeof color === 'string' ? { ...spec, ...(greys[color] ?? { color: 'var(--fg)' }) } : spec;
  }),
);
