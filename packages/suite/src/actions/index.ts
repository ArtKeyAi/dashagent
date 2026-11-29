import type { InputField, InputValues, RecordFields } from '@dashagent/types';

/** M6d actions, the pure parts: argument templates, inputs as a JSON schema, output parsing. Filled by task 2. */

/** An action's args with `{{inputs.<id>}}` and `{{record.<field>}}` filled in. */
export function renderArgs(args: string[], inputs: InputValues, record: RecordFields | null): string[] {
  void args;
  void inputs;
  void record;
  throw new Error('not implemented (M6d task 2)');
}

/** An action's inputs as a JSON schema, for its `action_<name>` tool. */
export function inputsSchema(fields: InputField[]): Record<string, unknown> {
  void fields;
  throw new Error('not implemented (M6d task 2)');
}

/** What an action's run gives: its JSON output and its `RESULT:` summary. */
export interface ActionOutput {
  output: unknown;
  summary: string | null;
}

/** The output from the `DASHAGENT_OUTPUT` file's text (`file`), else from stdout when the whole of it is JSON. */
export function parseActionOutput(stdout: string, file?: string | null): ActionOutput {
  void stdout;
  void file;
  throw new Error('not implemented (M6d task 2)');
}
