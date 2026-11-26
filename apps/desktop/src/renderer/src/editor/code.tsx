import { lazy, Suspense } from 'react';
import { cn } from '@dashagent/ui';
import type { CodeEditorProps } from './code-editor';

export type { CodeProblem } from './code-editor';

// CodeMirror's core is its own chunk, fetched the first time an editor shows; each language is another (languages.ts).
const Loaded = lazy(() => import('./code-editor').then((module) => ({ default: module.CodeEditor })));

/** A code editor, loaded on first use. While it loads, its box is already there, so nothing moves when it arrives. */
export function Code(props: CodeEditorProps) {
  return (
    <Suspense
      fallback={
        <div
          aria-busy
          aria-label="Loading the editor"
          style={props.grow ? { minHeight: (props.minHeight ?? 120) + 18 } : undefined}
          className={cn(props.grow ? 'rounded-sm border border-border-strong' : 'h-full', props.className)}
        />
      }
    >
      <Loaded {...props} />
    </Suspense>
  );
}
