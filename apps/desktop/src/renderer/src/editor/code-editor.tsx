import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder as placeholderText,
} from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { cn } from '@dashagent/ui';
import { codeHighlight, codeTheme } from './code-theme';
import { loadLanguage } from './languages';
import type { LanguageId } from './ops';

export interface CodeProblem {
  /** 1-based; null when the problem has no line. */
  line: number | null;
  message: string;
}

export interface CodeEditorProps {
  value: string;
  onChange?: (text: string) => void;
  /** A new key starts a new document (another file): its own undo history, scrolled to the top. */
  docKey: string;
  language: LanguageId | null;
  readOnly?: boolean;
  /** Shown as underlined lines with their message (the loader's problems after a refused save). */
  problems?: CodeProblem[];
  label: string;
  placeholder?: string;
  lineNumbers?: boolean;
  /** Grows with its text (a field in a form) instead of filling its parent and scrolling. */
  grow?: boolean;
  /** With `grow`, the height it starts at, in pixels. */
  minHeight?: number;
  className?: string;
}

/**
 * CodeMirror 6, themed from DESIGN.md's tokens. Ctrl+S belongs to the page (its own shortcut saves), so it isn't bound
 * here. Escape isn't bound either: the page blurs the editor on the first Escape, like any text field.
 */
export function CodeEditor({
  value,
  onChange,
  docKey,
  language,
  readOnly = false,
  problems,
  label,
  placeholder,
  lineNumbers: numbers = true,
  grow = false,
  minHeight = 120,
  className,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const emitted = useRef(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const compartments = useRef({ language: new Compartment(), readOnly: new Compartment() });

  useEffect(() => {
    const { language: languageSlot, readOnly: readOnlySlot } = compartments.current;
    const extensions: Extension[] = [
      numbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
      highlightSpecialChars(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      syntaxHighlighting(codeHighlight),
      EditorView.lineWrapping,
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, indentWithTab]),
      codeTheme,
      grow ? EditorView.theme({ '.cm-content': { minHeight: `${minHeight}px` } }) : EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { overflow: 'auto' } }),
      EditorView.contentAttributes.of({ 'aria-label': label }),
      placeholder ? placeholderText(placeholder) : [],
      languageSlot.of([]),
      readOnlySlot.of(readOnlyExtensions(readOnly)),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        const text = update.state.doc.toString();
        emitted.current = text;
        onChangeRef.current?.(text);
      }),
    ];
    const created = new EditorView({ state: EditorState.create({ doc: value, extensions }), parent: host.current! });
    view.current = created;
    emitted.current = value;
    return () => {
      created.destroy();
      if (view.current === created) view.current = null;
    };
    // A new document per key; the other props are applied by the effects below.
  }, [docKey]);

  // A value from outside (Discard, a reload after saving) replaces the text; the user's own typing comes back equal.
  useEffect(() => {
    const current = view.current;
    if (!current || value === emitted.current) return;
    emitted.current = value;
    current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    let live = true;
    const slot = compartments.current.language;
    if (!language) {
      view.current?.dispatch({ effects: slot.reconfigure([]) });
      return;
    }
    void loadLanguage(language).then(
      (extension) => {
        if (live) view.current?.dispatch({ effects: slot.reconfigure(extension) });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [language, docKey]);

  useEffect(() => {
    view.current?.dispatch({ effects: compartments.current.readOnly.reconfigure(readOnlyExtensions(readOnly)) });
  }, [readOnly, docKey]);

  useEffect(() => {
    const current = view.current;
    if (!current) return;
    const doc = current.state.doc;
    const diagnostics: Diagnostic[] = (problems ?? [])
      .filter((problem) => problem.line !== null)
      .map((problem) => {
        // The loader counts lines in the text it read; clamp, since the text may have changed since.
        const line = doc.line(Math.min(Math.max(1, problem.line!), doc.lines));
        return { from: line.from, to: line.to, severity: 'error', message: problem.message };
      });
    current.dispatch(setDiagnostics(current.state, diagnostics));
    const first = diagnostics[0];
    if (first) current.dispatch({ effects: EditorView.scrollIntoView(first.from, { y: 'center' }) });
  }, [problems, docKey]);

  return (
    <div
      ref={host}
      className={cn(
        'min-w-0 text-mono select-text',
        grow ? 'rounded-sm border border-border-strong focus-within:border-focus' : 'h-full min-h-0',
        className,
      )}
    />
  );
}

function readOnlyExtensions(readOnly: boolean): Extension {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}
