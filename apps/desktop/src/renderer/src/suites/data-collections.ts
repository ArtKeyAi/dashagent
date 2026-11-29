import type { DeclaredCollection, SuiteDeclares } from '@dashagent/types';

/** The reserved collection a suite's recorded outcomes live in (M6): one row per run, its id the run's id. */
export const OUTCOMES_COLLECTION = 'outcomes';

/**
 * The collections the Data tab lists: the declared ones, then the outcomes you recorded on runs when the suite
 * declares `outcomes:` fields.
 */
export function dataCollections(declares: Pick<SuiteDeclares, 'collections' | 'outcomes'>): DeclaredCollection[] {
  const declared = declares.collections ?? [];
  const fields = declares.outcomes ?? [];
  if (fields.length === 0) return declared;
  return [...declared, { name: OUTCOMES_COLLECTION, title: 'Outcomes', description: 'What you recorded on each run, one row per run.', key: null, fields }];
}
