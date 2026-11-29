import { parameterValues, readAppFiles } from '@dashagent/suite';
import type { InputField, SuiteParameters } from '@dashagent/types';

/**
 * Parameters (M5): the fields come from `suite.yaml`'s `parameters:`, the values from `preferences.md`'s front
 * matter, so an undo restores the values and the text together. Defaults fill what's missing.
 */

export function readParameters(folder: string, fields: InputField[]): SuiteParameters {
  return { fields, values: parameterValues(fields, readAppFiles(folder).preferences?.values ?? {}) };
}
