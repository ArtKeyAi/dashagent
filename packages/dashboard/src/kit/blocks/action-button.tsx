import type { InputValues, RecordRow } from '@dashagent/types';
import type { ButtonProps } from '@dashagent/ui';
import type { ReactNode } from 'react';

/**
 * M6d: runs a declared action, as your click. Inputs come from `inputs`, or a row's fields matched by name. Filled by
 * task 2; renders nothing until then.
 */
export function ActionButton(props: {
  name: string;
  inputs?: InputValues;
  /** The collection `record` belongs to. */
  collection?: string;
  record?: RecordRow;
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}) {
  void props;
  return null;
}
