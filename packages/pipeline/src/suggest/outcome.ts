import { detected, names, type Detected } from './signal';

/**
 * An outcome worth showing (M6b signal 4d): an `outcomes:` field, or a number field of a collection that runs keep
 * writing (a post's views), with enough values in history that a chart or a column would say something, while the
 * dashboard's source doesn't name it.
 */

/** Values in history that make a field worth showing. */
export const OUTCOME_VALUES = 5;

export interface MeasuredField {
  /** The field's id. */
  id: string;
  title: string;
  /** The collection of a measured number field; null for an `outcomes:` field. */
  collection: string | null;
  /** Values recorded so far (an outcome: runs with a value; a number field: values written by runs). */
  values: number;
}

export function outcomeSignals(fields: readonly MeasuredField[], source: string): Detected[] {
  return fields
    .filter((field) => field.values >= OUTCOME_VALUES && !names(source, field.id))
    .map((field) => {
      const where = field.collection ? `the ${field.collection} collection's ${field.id}` : `the outcome ${field.id}`;
      return detected(
        'outcome',
        `outcome:${field.collection ? `${field.collection}.` : ''}${field.id}`,
        `"${field.title}" has ${field.values} values in history, and no page shows it.`,
        [`${field.values} values of ${where}`],
        // The field itself: once decided, it stays quiet however many values it gets.
        field.collection ?? 'outcome',
      );
    });
}
