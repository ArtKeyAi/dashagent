import { z } from 'zod';
import { Manifest } from '../manifest';

/** A JSON Schema node, as `z.toJSONSchema` writes it. */
export type JsonSchema = Record<string, unknown>;

/**
 * `suite.yaml` as JSON Schema draft-07 (which editors' YAML support reads best), from the zod manifest and its
 * `.meta()`. Each regex's own message becomes `patternErrorMessage`, which editors show instead of the raw pattern
 * and the reference reads as the pattern in words. Refinements can't be expressed: they're the `x-rules`.
 */
export function suiteJsonSchema(): JsonSchema {
  return z.toJSONSchema(Manifest, {
    target: 'draft-7',
    io: 'input',
    unrepresentable: 'any',
    override: ({ zodSchema, jsonSchema }) => {
      for (const check of zodSchema._zod.def.checks ?? []) {
        const def = check._zod.def as { format?: string; error?: (issue: never) => unknown };
        const words = def.format === 'regex' ? def.error?.(undefined as never) : undefined;
        if (typeof words === 'string') jsonSchema['patternErrorMessage'] = words;
      }
    },
  }) as JsonSchema;
}
