/**
 * The importer (M4): turns a source (a plugin, a marketplace, a skill, an MCP server, a Goose recipe, an Archon
 * workflow, an agent project, a Dashagent pipeline) into a pipeline folder in the M3 format. Plain functions over
 * files: no agents, no network, no git. The orchestrator fetches and clones, runs the import agent and keeps state.
 * Notes: `docs/milestones/m4/importer.md`.
 *
 * An import, in order:
 * 1. `copySource(input, <data>/imports/<id>/src)` → `CopyReport`: the filtered copy (secrets, keys, symlinks out).
 * 2. `detectSource(copy, report.entry)` → `Detection`, or why it isn't a workflow.
 *    - Marketplace: `readMarketplace(copy)` → choices; `resolveChoice(market, name)` → a folder in the copy, a repo to
 *      clone (then copy its `subdir` through `copySource` and detect that), or a refusal. Read the plugin with
 *      `readSource(pluginRoot, detection, { market: { kind, entry } })`.
 *    - Several Archon workflows: `archonChoices(copy)`; read the chosen one with `{ ...detection, entry: choice.where }`.
 * 3. `readSource(root, detection, { name, copy: report })` → `SourceSummary` with a baseline draft.
 * 4. A Dashagent pipeline skips the agent: use `summary.baseline` as the draft. Otherwise the import agent gets
 *    `importPrompt(root, summary, { copy })` and three bridge tools: `listSource`, `readSourceFile` and import_submit,
 *    whose input is checked with `checkDraft` (schema: `draftJsonSchema()`); its problems go back to the agent.
 * 5. `finishImport({ summary, draft, copy, source: root, stage })` → checks, builds (`buildPipeline`, which ends with
 *    `loadPipeline`) and returns the `ImportReview`.
 * 6. Update from source: `fileHashes` of the last import, the folder and the new build, then
 *    `planMerge(base, ours, theirs, isGenerated)` and `mergeSummary(plan, conflicted)` for the review's `merge`.
 */

export { copySource, skipReason, CopyError, COPY_LIMITS, type CopyInput, type CopyLimits, type CopyReport } from './copy';
export { scrubSecrets, type SecretHit } from './secrets';
export { detectSource, type Detection, type DetectResult } from './detect';
export { readMarketplace, resolveChoice, archonChoices, type Marketplace, type ResolvedChoice } from './marketplace';
export { readSource, type ReadOptions } from './read';
export { Draft, DraftAgent, checkDraft, draftJsonSchema, toManifest, type DraftCheck } from './draft';
export { importPrompt, listSource, readSourceFile, type PromptOptions, type SourceRead } from './prompt';
export { buildPipeline, launchProblems, regenerateNativeFiles, setPipelineName, type BuildInput, type BuildResult } from './build';
export { buildReview, keptPath, type ReviewInput } from './review';
export { finishImport, type FinishResult } from './finish';
export { planMerge, mergeSummary, type FileMap, type MergeAction, type MergeStep } from './merge';
export { fileHashes, treeHash, listFiles } from './files';
export type * from './summary';
