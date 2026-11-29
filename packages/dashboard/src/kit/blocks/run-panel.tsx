/**
 * M6d: the floating run panel at the bottom of the dashboard: every active run with its stages, a waiting approval and
 * a link to its output. `labels` names stages by subagent (`{ write: 'Writing the draft' }`). Filled by task 5;
 * renders nothing until then.
 */
export function RunPanel({ labels }: { labels?: Record<string, string> }) {
  void labels;
  return null;
}
