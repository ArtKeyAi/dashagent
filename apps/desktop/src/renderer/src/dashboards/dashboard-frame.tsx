import { RpcError, type EditJob, type PipelineId, type RunId, type RunInfo } from '@dashagent/types';
import { parseCall, type SdkMethod } from '@dashagent/dashboard/protocol';
import { useEffect, useRef, useState } from 'react';
import { Button, cn, Spinner } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage, listen } from '@/lib/data';
import { isAlwaysAsk } from '@/pipelines/describe';
import type { FrameDraft } from './suggestion-state';
import { frameEventFor, hello, keyEventFor, parseFrameMessage, type HostMessage } from './wire';

/** An error the dashboard's code reported: its message, and where it happened when the frame knows. */
export interface FrameError {
  message: string;
  stack: string | null;
  componentStack: string | null;
}

/** What the host lends the relay: the runs it already follows, and its approval sheet (M5b D11). */
export interface FrameHost {
  runs: () => RunInfo[] | null;
  openApprovals: (target: { runId: RunId; stepId: string }) => void;
  /** A run the dashboard started was refused until something is connected: the host opens Connect (Setup). */
  openConnect?: () => void;
}

/** The answer a dashboard gets when it tries to decide an always-ask gate. The kit shows it beside its button. */
export const DECIDE_IN_APP = "Approve this in the app's approval sheet.";

/** How long a frame may take to say it rendered before the host shows it anyway. */
const READY_TIMEOUT = 2500;
/** The cross-fade between an old build and a new one (DESIGN.md: state changes, 180ms). */
const FADE = 180;

/** A frame on screen or on its way: the mounted URL it loads, and the suggestion whose draft it runs (M6b), if any. */
interface Frame {
  key: number;
  src: string;
  url: string;
  draft: FrameDraft | null;
  shown: boolean;
}

/**
 * A pipeline's dashboard in a sandboxed iframe: scripts, and pop-ups that main sends to the user's browser (https only);
 * no same-origin, forms, downloads or top navigation. Main
 * mints the `dashboard://<token>/` URL; the frame talks to the app only over the MessageChannel port it gets on each
 * load. The renderer only carries messages: calls go to the orchestrator with this pipeline's id added (a frame never
 * names a pipeline), results and this pipeline's events come back.
 *
 * A new build (or Reload) loads a second frame underneath; once it says it rendered, it fades in over the old one and
 * the old one goes, so the dashboard never flashes empty or shifts. A suggested update's draft (M6b) is the same move:
 * main mounts the draft under its own token, the draft's frame fades in over the dashboard, and back again on Discard.
 * Each frame keeps its token until it has faded out. Mount it with `key={pipelineId}`: it doesn't follow a new pipeline.
 */
export function DashboardFrame({
  pipelineId,
  draft,
  version,
  job,
  title,
  host,
  onError,
}: {
  pipelineId: PipelineId;
  /** M6b: the suggestion whose draft to run instead of the dashboard's own build, or null. */
  draft: FrameDraft | null;
  /** Changes when the frame should load again: a new build id (the draft's, while one shows), or Reload. */
  version: string;
  /** The pipeline's edit job, handed to each frame with its port. */
  job: EditJob | null;
  title: string;
  host: FrameHost;
  /** An error the frame reported, with the draft it was running (null for the dashboard's own build). */
  onError: (error: FrameError, draft: FrameDraft | null) => void;
}) {
  const [target, setTarget] = useState<{ url: string; draft: FrameDraft | null } | null>(null);
  const [mountError, setMountError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [broken, setBroken] = useState(false);
  const [retries, setRetries] = useState(0);
  // A frame that broke is remounted once on its own; if the new one breaks too, the host says so and offers Reload.
  const remounted = useRef<string | null>(null);
  const counter = useRef(0);
  const ports = useRef(new Set<MessagePort>());
  // Every URL main minted for this page and not yet forgotten.
  const mounted = useRef(new Set<string>());
  const jobRef = useRef(job);
  jobRef.current = job;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // Read through a ref by each call, so a new host object never reconnects a frame's port.
  const hostRef = useRef(host);
  hostRef.current = host;
  const suggestionId = draft?.suggestionId ?? null;

  // Main mints a token per mount: one for the dashboard's own build, one per draft shown. A mount that answers after
  // we moved on is let go.
  useEffect(() => {
    let live = true;
    setMountError(null);
    call('dashboards.mount', { pipelineId, ...(suggestionId ? { suggestionId } : {}) }).then(
      (result) => {
        if (!live) {
          void call('dashboards.unmount', { url: result.url }).catch(() => {});
          return;
        }
        mounted.current.add(result.url);
        setTarget({ url: result.url, draft: draftRef.current });
      },
      (cause: unknown) => {
        if (!live) return;
        // A draft that can't be mounted counts as a draft that broke; the dashboard's own build says so in place.
        if (draftRef.current) onErrorRef.current({ message: errorMessage(cause), stack: null, componentStack: null }, draftRef.current);
        else setMountError(errorMessage(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [pipelineId, suggestionId, attempt]);

  // Each new version is a new frame on top, hidden until it's ready. The shown frame stays under it; one still on its
  // way is dropped, so stepping quickly never leaves the area empty.
  useEffect(() => {
    if (!target || (target.draft?.suggestionId ?? null) !== suggestionId) return;
    counter.current += 1;
    const key = counter.current;
    setBroken(false);
    setFrames((current) => [
      ...current.filter((frame) => frame.shown).slice(-1),
      { key, src: versioned(target.url, key), url: target.url, draft: target.draft, shown: false },
    ]);
  }, [target, suggestionId, version, retries]);

  // A token is forgotten once no frame uses it and it isn't the one to show; all of them when the page goes.
  useEffect(() => {
    for (const url of mounted.current) {
      if (url === target?.url || frames.some((frame) => frame.url === url)) continue;
      mounted.current.delete(url);
      void call('dashboards.unmount', { url }).catch(() => {});
    }
  }, [frames, target]);
  useEffect(() => {
    const urls = mounted.current;
    return () => {
      for (const url of urls) void call('dashboards.unmount', { url }).catch(() => {});
      urls.clear();
    };
  }, []);

  // This pipeline's events go to every connected frame.
  useEffect(
    () =>
      listen((event) => {
        if (event.name !== 'dashboards.frame') return;
        const forFrame = frameEventFor(pipelineId, event.payload);
        if (!forFrame) return;
        const message: HostMessage = { type: 'event', event: forFrame };
        for (const port of ports.current) port.postMessage(message);
      }),
    [pipelineId],
  );

  const show = (key: number) => {
    setFrames((current) => current.map((frame) => (frame.key === key ? { ...frame, shown: true } : frame)));
    // The older frame goes once the new one has faded in over it.
    window.setTimeout(() => setFrames((current) => current.filter((frame) => frame.key >= key)), FADE + 40);
  };

  const failed = (frame: Frame, error: FrameError) => {
    // A draft that breaks before it showed never fades in: the page moves on, and this frame goes.
    if (frame.draft && !frame.shown) setFrames((current) => current.filter((other) => other.key !== frame.key));
    onErrorRef.current(error, frame.draft);
  };

  if (mountError) {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <p className="max-w-[400px] text-center text-body text-fg-secondary [overflow-wrap:anywhere]">
          Couldn’t open the dashboard: {mountError}{' '}
          <button type="button" className="text-fg underline underline-offset-2" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      </div>
    );
  }

  const anyShown = frames.some((frame) => frame.shown);
  return (
    <div className="relative h-full w-full">
      {!anyShown && <FrameLoading />}
      {frames.map((frame, index) => (
        <FrameView
          key={frame.key}
          src={frame.src}
          title={frame.draft ? `${title}, running the suggested update “${frame.draft.title}”` : title}
          pipelineId={pipelineId}
          draft={frame.draft}
          shown={frame.shown}
          // Only the newest frame takes input; an outgoing one is inert while it fades.
          current={index === frames.length - 1}
          jobRef={jobRef}
          hostRef={hostRef}
          ports={ports.current}
          onReady={() => show(frame.key)}
          onError={(error) => failed(frame, error)}
          onBroken={() => {
            if (remounted.current !== version) {
              remounted.current = version;
              setRetries((n) => n + 1);
            } else {
              setBroken(true);
            }
          }}
        />
      ))}
      {broken && (
        <div className="absolute inset-0 flex items-center justify-center bg-bg px-6 transition-opacity duration-180 ease-out starting:opacity-0">
          <div className="flex max-w-[400px] flex-col items-center text-center">
            <h2 className="text-title-sm text-fg">The dashboard left its page</h2>
            <p className="mt-1 text-body text-fg-secondary">Dashboards can’t navigate, so it was stopped. Reload it to start it again.</p>
            <Button className="mt-6" onClick={() => setRetries((n) => n + 1)}>
              Reload dashboard
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function versioned(url: string, version: number): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('v', String(version));
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Shown only if the first frame takes a moment, so a quick load doesn't flash a spinner. */
function FrameLoading() {
  return (
    <div
      aria-busy
      className="absolute inset-0 flex items-center justify-center gap-2 text-caption text-fg-tertiary transition-opacity delay-400 duration-180 ease-out starting:opacity-0"
    >
      <Spinner />
      Loading the dashboard
    </div>
  );
}

function FrameView({
  src,
  title,
  pipelineId,
  draft,
  shown,
  current,
  jobRef,
  hostRef,
  ports,
  onReady,
  onError,
  onBroken,
}: {
  src: string;
  title: string;
  pipelineId: PipelineId;
  /** The draft this frame runs, told to it in the hello. Fixed for the frame's life. */
  draft: FrameDraft | null;
  shown: boolean;
  current: boolean;
  jobRef: { current: EditJob | null };
  hostRef: { current: FrameHost };
  ports: Set<MessagePort>;
  onReady: () => void;
  onError: (error: FrameError) => void;
  onBroken: () => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ onReady, onError, onBroken });
  latest.current = { onReady, onError, onBroken };
  const draftRef = useRef(draft);

  useEffect(() => {
    const iframe = ref.current;
    if (!iframe) return;
    let port: MessagePort | null = null;
    let readyTimer = 0;
    let ready = false;
    const markReady = () => {
      if (ready) return;
      ready = true;
      window.clearTimeout(readyTimer);
      latest.current.onReady();
    };

    const reply = (target: MessagePort, message: HostMessage) => {
      if (port === target) target.postMessage(message);
    };

    const onMessage = (target: MessagePort) => (event: MessageEvent) => {
      const message = parseFrameMessage(event.data);
      if (!message) return;
      switch (message.type) {
        case 'call': {
          const checked = parseCall(message);
          if (!checked.ok) {
            reply(target, { type: 'result', id: message.id, ok: false, error: { message: checked.message } });
            return;
          }
          relay(pipelineId, checked.method, checked.params, hostRef.current).then(
            (result) => reply(target, { type: 'result', id: message.id, ok: true, result }),
            (cause: unknown) => {
              // A run refused for something missing opens Connect in the app, and the dashboard says nothing was spent.
              const missing = cause instanceof RpcError && cause.code === 'requirements_missing';
              if (missing) hostRef.current.openConnect?.();
              const text = missing ? `${errorMessage(cause)} Nothing was spent; Setup is open in the app.` : errorMessage(cause);
              reply(target, { type: 'result', id: message.id, ok: false, error: { message: text } });
            },
          );
          return;
        }
        case 'key': {
          const init = keyEventFor(message.key, platform === 'darwin');
          if (init) window.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
          return;
        }
        case 'ready':
          markReady();
          return;
        case 'error':
          latest.current.onError({ message: message.message, stack: message.stack, componentStack: message.componentStack ?? null });
          return;
      }
    };

    // A frame loads once. A second load means it navigated (main blocks that, and Chromium shows an error page): it
    // gets no port, and the host says the dashboard stopped.
    let loads = 0;
    const onLoad = () => {
      loads += 1;
      if (port) {
        ports.delete(port);
        port.close();
        port = null;
      }
      if (loads > 1) {
        window.clearTimeout(readyTimer);
        latest.current.onBroken();
        return;
      }
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = onMessage(port);
      ports.add(port);
      // The frame's origin is opaque (sandboxed without same-origin), so '*' is the only target that reaches it.
      iframe.contentWindow?.postMessage(hello(jobRef.current, draftRef.current), '*', [channel.port2]);
      window.clearTimeout(readyTimer);
      readyTimer = window.setTimeout(markReady, READY_TIMEOUT);
    };

    iframe.addEventListener('load', onLoad);
    return () => {
      iframe.removeEventListener('load', onLoad);
      window.clearTimeout(readyTimer);
      if (port) {
        ports.delete(port);
        port.close();
      }
    };
  }, [pipelineId, ports, jobRef, hostRef]);

  return (
    <iframe
      ref={ref}
      src={src}
      title={title}
      // No allow-same-origin, so the frame can't reach the app's storage, DOM or bridge. Pop-ups reach main's window-open
      // handler, which sends https to the user's browser and denies the rest (spike: frame.md).
      sandbox="allow-scripts allow-popups"
      // The kit's Copy buttons write to the clipboard; main grants dashboards that one permission and nothing else.
      allow="clipboard-write"
      referrerPolicy="no-referrer"
      inert={!current || undefined}
      className={cn(
        'absolute inset-0 size-full border-0 bg-bg transition-opacity duration-180 ease-out motion-reduce:duration-120',
        shown ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    />
  );
}

/**
 * Carries one checked SDK call. Opening or revealing a file is the host's job: the orchestrator resolves the path
 * inside the pipeline folder, then the app opens it. The approval sheet is the host's too (M5b D11):
 * - `approvals.show` opens it on a gate and answers `{}`;
 * - `runs.decide` on a money, publish, send or delete gate is never forwarded, approve or reject: the sheet opens on
 *   that gate and the frame's call fails with `DECIDE_IN_APP`. The orchestrator refuses it in code as well; this is
 *   where the user is shown the way. A gate the host can't look up is not forwarded either.
 * Everything else goes to the orchestrator as it is.
 */
async function relay(pipelineId: PipelineId, method: SdkMethod, params: unknown, host: FrameHost): Promise<unknown> {
  if (method === 'files.open' || method === 'files.reveal') {
    const { path } = params as { path: string };
    const resolved = await call('dashboards.filePath', { pipelineId, path });
    await call(method, { path: resolved.path });
    return {};
  }
  if (method === 'approvals.show') {
    const { runId, stepId } = params as { runId: RunId; stepId: string };
    host.openApprovals({ runId, stepId });
    return {};
  }
  if (method === 'runs.decide') {
    const { runId, stepId } = params as { runId: RunId; stepId: string };
    const known = host.runs()?.find((run) => run.id === runId);
    const gateIn = (run: RunInfo | undefined) => run?.gates.find((gate) => gate.stepId === stepId);
    // A gate newer than the host's copy is looked up afresh; a run that can't be read fails the call here.
    const run = known && gateIn(known) ? known : await call('runs.get', { runId });
    const gate = gateIn(run);
    if (run.pipelineId === pipelineId && gate && isAlwaysAsk(gate.spec.kind)) {
      host.openApprovals({ runId, stepId });
      throw new Error(DECIDE_IN_APP);
    }
  }
  return call('dashboards.call', { pipelineId, method, params });
}
