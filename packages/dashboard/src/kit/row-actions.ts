import { Children, Fragment, isValidElement, type ReactNode } from 'react';

/** How many actions a table row shows; the rest wait in the row's sheet, behind More. */
export const ROW_ACTIONS_SHOWN = 2;

type WithChildren = { children?: ReactNode };

function flatten(node: ReactNode): ReactNode[] {
  return Children.toArray(node).flatMap((child) => (isValidElement<WithChildren>(child) && child.type === Fragment ? flatten(child.props.children) : [child]));
}

/**
 * Each action in what a table's `rowActions` gave: fragments flattened, and a lone `span` or `div` that only wraps
 * elements (a dashboard's own `<span className="flex gap-2">` around its buttons) unwrapped. A wrapper with text in it
 * stays one item.
 */
export function rowActionList(node: ReactNode): ReactNode[] {
  const items = flatten(node);
  const only = items[0];
  if (items.length === 1 && isValidElement<WithChildren>(only) && (only.type === 'span' || only.type === 'div')) {
    const inner = flatten(only.props.children);
    if (inner.length > 0 && inner.every((item) => isValidElement(item))) return inner;
  }
  return items;
}

/** The actions a row shows inline, and whether more wait in its sheet. */
export function splitRowActions(node: ReactNode): { shown: ReactNode[]; more: boolean } {
  const actions = rowActionList(node);
  return { shown: actions.slice(0, ROW_ACTIONS_SHOWN), more: actions.length > ROW_ACTIONS_SHOWN };
}
