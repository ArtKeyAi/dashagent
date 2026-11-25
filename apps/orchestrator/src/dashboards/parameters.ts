import { parameterValues, readAppFiles } from '@dashagent/pipeline';
import type { InputField, PipelineParameters } from '@dashagent/types';

/**
 * Parameters (M5): the fields come from `pipeline.yaml`'s `parameters:`, the values from `preferences.md`'s front
 * matter, so an undo restores the values and the text together. Defaults fill what's missing.
 */

export function readParameters(folder: string, fields: InputField[]): PipelineParameters {
  return { fields, values: parameterValues(fields, readAppFiles(folder).preferences?.values ?? {}) };
}
