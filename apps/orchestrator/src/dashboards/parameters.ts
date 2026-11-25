import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parameterValues, PREFERENCES_FILE, readAppFiles, withParameterValues } from '@dashagent/pipeline';
import type { InputField, InputValues, PipelineParameters } from '@dashagent/types';

/**
 * Parameters (M5): the fields come from `pipeline.yaml`'s `parameters:`, the values from `preferences.md`'s front
 * matter, so an undo restores the values and the text together. Defaults fill what's missing.
 */

export function readParameters(folder: string, fields: InputField[]): PipelineParameters {
  return { fields, values: parameterValues(fields, readAppFiles(folder).preferences?.values ?? {}) };
}

/**
 * Writes values into `preferences.md`'s front matter, leaving its body as it is (created when missing). For the
 * parameter save (task 6), which then commits the file with the agent's edits.
 */
export function writeParameterValues(folder: string, values: InputValues): void {
  const file = join(folder, PREFERENCES_FILE);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(temp, withParameterValues(text, values), 'utf8');
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
