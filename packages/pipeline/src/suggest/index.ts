export type { Detected } from './signal';
export { DashboardShape, outputKind, shapeOf, shapeSignals, type ShapeInput } from './shape';
export { FEEDBACK_MERGES, feedbackSignals, RuleMerge } from './feedback';
export { MANUAL_TIMES, MANUAL_WINDOW_MS, manualSignals, SIMILAR_WORDS, type ManualRun, type UserMessage } from './manual';
export { OUTCOME_VALUES, outcomeSignals, type MeasuredField } from './outcome';
export { canonical, emptySuggestState, fireable, fires, KeyEntry, KeyStatus, MERGES_KEPT, outdateSignals, recordKeys, retryable, setStatus, StoredSignal, SuggestState } from './dedupe';
export { strippable, stripSuggested } from './strip';
