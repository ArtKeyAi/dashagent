/**
 * M6d, first start: finds the old `pipelines.json`, removes each entry's app data (runs, checkpoints, settings,
 * schedules) through the suites' own Remove code, and returns what it removed for the one notice. It keeps the old
 * names (`pipelines.json`, `pipelines/<id>/`). Not called until task 7 fills it.
 */
export async function cleanupLegacy(dataDir: string): Promise<{ removed: string[] }> {
  void dataDir;
  throw new Error('not implemented (M6d task 7)');
}
