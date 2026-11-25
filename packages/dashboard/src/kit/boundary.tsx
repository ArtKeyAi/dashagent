import { Button, EmptyState } from '@dashagent/ui';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertIcon } from './icons';

/**
 * Catches a render error in part of a dashboard and shows a calm error state with Try again, instead of a blank
 * frame. The error goes to `window`'s error handlers, so the runtime reports it to the app.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; title?: string }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo) {
    globalThis.reportError?.(error);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <EmptyState
        icon={AlertIcon}
        title={this.props.title ?? 'This part of the dashboard stopped working'}
        action={<Button onClick={() => this.setState({ error: null })}>Try again</Button>}
      >
        <span className="block">{error.message || 'An error with no message.'}</span>
        <span className="mt-1 block text-caption text-fg-tertiary">The error is shown in the app too. Ask for a fix in the Edit box.</span>
      </EmptyState>
    );
  }
}
