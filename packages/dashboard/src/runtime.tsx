// First, before any zod schema is built (see the file).
import './jitless';
import { Button, EmptyState } from '@halfdesk/ui';
import * as React from 'react';
import { useEffect, type ComponentType } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactDOMClient from 'react-dom/client';
import { catchErrors, connect, forwardConsole, forwardKeys, trackModality, type Connection } from './client';
import * as dashboard from './index';
import { ErrorBoundary } from './kit/boundary';
import { FileDrop } from './kit/file-drop';
import { AlertIcon } from './kit/icons';
import { view } from './kit/view';
import { DashboardProvider } from './react';

/**
 * The runtime every dashboard frame loads before the dashboard's own compiled script. It:
 * - exposes the modules a dashboard may import on `window.__halfdesk.modules` (the build maps the dashboard's
 *   imports of `react`, `react/jsx-runtime`, `react-dom/client` and `@halfdesk/dashboard` onto them);
 * - waits for the host's `hello` and port, forwards the host's shortcuts and reports uncaught errors;
 * - mounts the dashboard's default export, which its script hands over with `window.__halfdesk.mount(App)`,
 *   inside `DashboardProvider` and an error boundary, into `#root`, beside the dashboard-wide file drop.
 */

type AppModule = ComponentType | { default?: ComponentType };

export interface HalfdeskGlobal {
  modules: Record<string, unknown>;
  mount: (app: AppModule) => void;
}

declare global {
  interface Window {
    __halfdesk?: HalfdeskGlobal;
  }
}

/** How long after the page loads a dashboard has to call `mount` before the frame says it didn't start. */
const MOUNT_GRACE_MS = 4000;

const errors = catchErrors();
trackModality();
const connecting = connect();
let connection: Connection | null = null;
let App: ComponentType | null = null;
let failure: string | null = null;
let root: ReactDOMClient.Root | null = null;

function rootElement(): HTMLElement {
  let element = document.getElementById('root');
  if (!element) {
    element = document.createElement('div');
    element.id = 'root';
    document.body.append(element);
  }
  return element;
}

/** Tells the host the dashboard rendered, once. */
function Ready({ connection }: { connection: Connection }) {
  useEffect(() => connection.send({ type: 'ready' }), [connection]);
  return null;
}

function Problem({ title, message }: { title: string; message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <EmptyState icon={AlertIcon} title={title} action={<Button onClick={() => location.reload()}>Reload</Button>}>
        {message}
      </EmptyState>
    </div>
  );
}

function render() {
  // React hands render errors here as the real Error. The window `error` event can't be used for them: the frame's
  // origin is opaque, so every script is cross-origin to it and the browser mutes the event to "Script error.".
  root ??= ReactDOMClient.createRoot(rootElement(), {
    onCaughtError: (error, info) => {
      errors.report(error, info.componentStack);
      console.error(error, info.componentStack);
    },
    onUncaughtError: (error, info) => {
      errors.report(error, info.componentStack);
      console.error(error, info.componentStack);
    },
  });
  if (failure && !connection) {
    root.render(<Problem title="The dashboard couldn’t connect" message={failure} />);
    return;
  }
  if (!connection) return;
  if (!App) {
    if (failure) root.render(<Problem title="The dashboard didn’t start" message={failure} />);
    return;
  }
  root.render(
    <DashboardProvider connection={connection}>
      <ErrorBoundary title="The dashboard stopped working">
        <App />
      </ErrorBoundary>
      <FileDrop />
      <Ready connection={connection} />
    </DashboardProvider>,
  );
}

/** Called by the dashboard's compiled script with its module (or its default export). */
export function mount(app: AppModule) {
  const component = typeof app === 'function' ? app : app?.default;
  if (typeof component !== 'function') {
    failure = 'Its App.tsx has no default export. Export the dashboard’s root component as default.';
    errors.report(new Error(failure));
  } else {
    App = component;
  }
  render();
}

connecting.then(
  (connected) => {
    connection = connected;
    errors.attach((message) => connected.send(message));
    forwardKeys((message) => connected.send(message));
    if (connected.hello.dev) forwardConsole((message) => connected.send(message));
    // Where the user was in the frame this one replaces; the kit's pages, tabs and sheets open there.
    view.start(connected.hello.view, (next) => connected.send({ type: 'view', view: next }));
    render();
  },
  (cause: unknown) => {
    failure = cause instanceof Error ? cause.message : String(cause);
    render();
  },
);

// A dashboard whose script threw before calling `mount` would otherwise leave the frame blank.
window.addEventListener('load', () => {
  setTimeout(() => {
    if (App || failure) return;
    failure = 'Its code stopped before the dashboard could render. The error is shown in the app.';
    render();
  }, MOUNT_GRACE_MS);
});

window.__halfdesk ??= {
  modules: {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'react-dom/client': ReactDOMClient,
    '@halfdesk/dashboard': dashboard,
  },
  mount,
};
