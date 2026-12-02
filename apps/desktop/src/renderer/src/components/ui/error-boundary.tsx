import { TriangleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Button, EmptyState } from '@halfdesk/ui';

/**
 * Catches a render error in one part of a window (a suite, a side panel) and shows a calm error state with Try again,
 * so one crash never blanks the whole window. Try again renders the part afresh; reloading the window isn't possible
 * (main blocks navigation). `resetKey` clears the error when it changes, for example on another panel.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; title?: string; resetKey?: unknown }, { error: Error | null; key: unknown }> {
  override state: { error: Error | null; key: unknown } = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: { resetKey?: unknown }, state: { error: Error | null; key: unknown }) {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
  }

  override componentDidCatch(error: Error) {
    console.error('[halfdesk] A part of the window crashed:', error);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex min-h-full items-center justify-center px-6 py-12">
        <EmptyState
          icon={TriangleAlert}
          title={this.props.title ?? 'This part stopped working'}
          action={<Button onClick={() => this.setState({ error: null })}>Try again</Button>}
        >
          <span className="block [overflow-wrap:anywhere]">{error.message || 'An error with no message.'}</span>
        </EmptyState>
      </div>
    );
  }
}
