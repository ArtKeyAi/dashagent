import { createElement, Fragment, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { splitRowActions } from './row-actions';

const Button = ({ children }: { children?: ReactNode }) => createElement('button', null, children);
const button = (label: string) => createElement(Button, { key: label }, label);
const labels = (nodes: ReactNode[]) => nodes.map((node) => (node as ReactElement<{ children: string }>).props.children);
const five = ['Check', 'Refresh', 'Publish', 'Rewrite', 'Pitch'];

describe('splitRowActions', () => {
  it('shows the first two of a fragment or a wrapping span and puts the rest behind More', () => {
    // A fragment nested in a fragment, as conditionals produce.
    const fragment = createElement(Fragment, null, button('Check'), createElement(Fragment, null, ...five.slice(1).map(button)));
    const span = createElement('span', { className: 'flex flex-wrap gap-2' }, ...five.map(button));
    for (const node of [fragment, span]) {
      const { shown, more } = splitRowActions(node);
      expect(labels(shown)).toEqual(['Check', 'Refresh']);
      expect(more).toBe(true);
    }
  });

  it('keeps one or two actions, nothing, and a wrapper with text as they are', () => {
    expect(splitRowActions(button('Write blog'))).toMatchObject({ more: false });
    expect(labels(splitRowActions([button('Check'), null, button('Publish')]).shown)).toEqual(['Check', 'Publish']);
    expect(splitRowActions(null)).toEqual({ shown: [], more: false });
    const status = splitRowActions(createElement('span', null, 'Written ', button('Undo'), button('Edit'), button('Delete')));
    expect(status.shown).toHaveLength(1);
    expect(status.more).toBe(false);
  });
});
