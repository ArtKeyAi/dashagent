import {
  AssistantRuntimeProvider,
  AuiIf,
  MessageNotSentError,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import type { AgentInfo, ChatId, ChatInfo, ChatItem } from '@dashagent/types';
import { ArrowDown, RotateCw, TriangleAlert } from 'lucide-react';
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@dashagent/ui';
import { EmptyState } from '@dashagent/ui';
import { Notice } from '@dashagent/ui';
import { pages } from '@/components/sidebar';
import { ServiceDown } from '@/components/ui/service-down';
import { LoadingButton, Spinner } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage, listen, useServiceRunning } from '@/lib/data';
import { cn } from '@dashagent/ui';
import { ChatEmpty } from './chat-empty';
import { ChatActionsContext, type Answer, type ChatActions } from './chat-context';
import { applyItem, fold, hasRecordedAnswers, inferPermission, waitsForUser, withBusy, type ChatMessage } from './chat-log';
import { DataPart, Thinking, type PartData } from './chat-parts';
import { Composer } from './composer';
import { aboutFor, ComposerPrefill, forgetAbout } from './composer-prefill';
import { MarkdownText } from './markdown';

/**
 * One chat: a pipeline's, or the app chat. Its transcript comes from the orchestrator (`chat.open`, then
 * `chat.event` and `chat.busy`); assistant-ui's external-store runtime renders it and drives the composer.
 */
export function ChatThread({ chatId }: { chatId: ChatId }) {
  return <Chat key={chatId} chatId={chatId} />;
}

type Loaded = { info: Omit<ChatInfo, 'items'>; log: ChatMessage[]; openedAt: number; generation: number };

const agentNames: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity' };
const agentsShortcut = `${platform === 'darwin' ? '⌘' : 'Ctrl+'}${pages.findIndex((page) => page.id === 'agents') + 1}`;

function Chat({ chatId }: { chatId: ChatId }) {
  const service = useServiceRunning();
  const [chat, setChat] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(() => new Map());
  const [sendError, setSendError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [resetting, setResetting] = useState(false);
  const agents = useAgents(service.running);
  const generation = useRef(0);
  // The index the next new item will have in the transcript. Events at a lower index are already in it.
  const nextIndex = useRef(0);

  // Subscribe first, then open: events that arrive before the transcript are kept, and applied after it when they're
  // newer than it (by index).
  useEffect(() => {
    if (!service.running) return;
    let opened = false;
    let cancelled = false;
    const early: Array<{ index: number; item: ChatItem }> = [];
    const stop = listen((event) => {
      if (event.name === 'chat.event' && event.payload.chatId === chatId) {
        const { index, item } = event.payload;
        if (!opened) early.push({ index, item });
        else if (index >= nextIndex.current) {
          nextIndex.current = index + 1;
          setChat((current) => current && { ...current, log: applyItem(current.log, item) });
        }
      }
      if (event.name === 'chat.busy' && event.payload.chatId === chatId && opened) {
        setBusy(event.payload.busy);
        if (!event.payload.busy) setStopping(false);
      }
    });
    call('chat.open', { chatId }).then(
      ({ items, ...info }) => {
        if (cancelled) return;
        opened = true;
        const newer = early.filter((event) => event.index >= items.length).sort((a, b) => a.index - b.index);
        nextIndex.current = (newer.at(-1)?.index ?? items.length - 1) + 1;
        setLoadError(null);
        setBusy(info.busy);
        setChat({ info, log: fold([...items, ...newer.map((event) => event.item)]), openedAt: Date.now(), generation: generation.current });
      },
      (error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      },
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [chatId, service.running, attempt]);

  const log = chat?.log;
  const recordsAnswers = useMemo(() => (log ? hasRecordedAnswers(log) : false), [log]);

  const mark = useCallback((requestId: string, answer: Answer | null) => {
    setAnswers((current) => {
      const next = new Map(current);
      if (answer) next.set(requestId, answer);
      else next.delete(requestId);
      return next;
    });
  }, []);

  const actions = useMemo<Omit<ChatActions, 'agentName' | 'openedAt' | 'answers' | 'recordsAnswers'>>(
    () => ({
      chatId,
      answerPermission: (requestId, decision, note) => {
        const sending = decision === 'allow' ? 'allowing' : 'denying';
        mark(requestId, { type: 'permission', state: sending, error: null });
        call('chat.answer', {
          chatId,
          requestId,
          answer: { type: 'permission', decision, ...(note ? { message: note } : {}) },
        }).then(
          () => mark(requestId, { type: 'permission', state: decision === 'allow' ? 'allowed' : 'denied', note }),
          (error: unknown) => mark(requestId, { type: 'permission', state: 'pending', error: errorMessage(error) }),
        );
      },
      answerQuestion: (requestId, values) => {
        mark(requestId, { type: 'question', state: 'sending', error: null });
        call('chat.answer', { chatId, requestId, answer: { type: 'question', answers: values } }).then(
          () => mark(requestId, { type: 'question', state: 'answered', answers: values }),
          (error: unknown) => mark(requestId, { type: 'question', state: 'pending', error: errorMessage(error) }),
        );
      },
      answerConfirm: (requestId, ok) => {
        // The card stays busy until the service sends its new state.
        mark(requestId, { type: 'confirm', sending: ok ? 'confirm' : 'cancel', error: null });
        call('chat.answer', { chatId, requestId, answer: { type: 'confirm', ok } }).catch((error: unknown) =>
          mark(requestId, { type: 'confirm', sending: null, error: errorMessage(error) }),
        );
      },
    }),
    [chatId, mark],
  );

  const stop = useCallback(async () => {
    setStopping(true);
    try {
      await call('chat.stop', { chatId });
    } catch (error) {
      setStopping(false);
      setSendError(`Couldn't stop the agent: ${errorMessage(error)}`);
    }
  }, [chatId]);

  const send = useCallback(
    async (text: string) => {
      setSendError(null);
      // M6b: a message Adjust in chat started says which suggestion it's about.
      const about = aboutFor(chatId, text);
      await call('chat.send', { chatId, text, ...(about ? { about } : {}) });
      forgetAbout(chatId);
    },
    [chatId],
  );

  const reset = useCallback(async () => {
    setResetting(true);
    setSendError(null);
    try {
      const { items, ...info } = await call('chat.reset', { chatId });
      generation.current += 1;
      nextIndex.current = items.length;
      setAnswers(new Map());
      setBusy(info.busy);
      setChat({ info, log: fold(items), openedAt: Date.now(), generation: generation.current });
    } catch (error) {
      setSendError(`Couldn't start a new chat: ${errorMessage(error)}`);
    } finally {
      setResetting(false);
    }
  }, [chatId]);

  if (!chat) {
    if (!service.running) {
      return (
        <ServiceDown service={service}>
          The chat runs through the background service. Restart it to pick up where you left off.
        </ServiceDown>
      );
    }
    if (loadError) {
      return (
        <div className="flex h-full items-center justify-center pb-16">
          <EmptyState
            icon={TriangleAlert}
            title="Couldn't open this chat"
            action={
              <Button variant="primary" onClick={() => setAttempt((value) => value + 1)}>
                <RotateCw strokeWidth={1.75} aria-hidden />
                Try again
              </Button>
            }
          >
            {loadError}
          </EmptyState>
        </div>
      );
    }
    // Opening: the composer's place is kept, so nothing jumps when the transcript arrives.
    return <ChatLayout loading />;
  }

  const agent = agents?.find((candidate) => candidate.id === chat.info.agentId) ?? null;
  const agentName = agent?.name ?? (chat.info.agentId ? agentNames[chat.info.agentId] : null) ?? 'The agent';
  const reason = composerReason(service, chat.info, agent);

  return (
    <ChatActionsContext.Provider value={{ ...actions, agentName, openedAt: chat.openedAt, answers, recordsAnswers }}>
      <ChatRuntime
        key={chat.generation}
        log={chat.log}
        busy={busy}
        stopping={stopping}
        resetting={resetting}
        pipeline={chat.info.pipelineId !== null}
        reason={reason}
        sendError={sendError}
        onSend={send}
        onSendError={setSendError}
        onStop={stop}
        onReset={reset}
      />
    </ChatActionsContext.Provider>
  );
}

type RuntimeProps = {
  log: ChatMessage[];
  busy: boolean;
  stopping: boolean;
  resetting: boolean;
  pipeline: boolean;
  reason: ReactNode | null;
  sendError: string | null;
  onSend: (text: string) => Promise<void>;
  onSendError: (message: string) => void;
  onStop: () => Promise<void>;
  onReset: () => Promise<void>;
};

/** The assistant-ui runtime over our transcript. Remounted on "New chat", so it starts from a clean thread. */
function ChatRuntime({ log, busy, stopping, resetting, pipeline, reason, sendError, onSend, onSendError, onStop, onReset }: RuntimeProps) {
  // When the agent isn't working, its last turn can't still be running.
  const messages = useMemo(() => withBusy(log, busy), [log, busy]);
  const onNew = useCallback(
    async (message: AppendMessage) => {
      const text = message.content
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n')
        .trim();
      if (!text) return;
      try {
        await onSend(text);
      } catch (error) {
        // Not sent: assistant-ui puts the text back in the composer, so nothing typed is lost.
        onSendError(`Couldn't send: ${errorMessage(error)}`);
        throw new MessageNotSentError(errorMessage(error));
      }
    },
    [onSend, onSendError],
  );

  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage,
    isRunning: busy,
    isDisabled: reason !== null,
    onNew,
    onCancel: onStop,
  });

  // Escape stops the agent from the message box (assistant-ui handles that one) or from anywhere outside a field,
  // unless it's closing a dialog or menu first. In a card's field (a key, a note) it stays that field's own key.
  useEffect(() => {
    if (!busy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || stopping) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[data-radix-popper-content-wrapper]')) return;
      void onStop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, stopping, onStop]);

  const working = busy && !waitsForUser(messages);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ComposerPrefill />
      <ChatLayout
        thread={
          <>
            <AuiIf condition={(state) => state.thread.isEmpty}>
              <ChatEmpty pipeline={pipeline} disabled={reason !== null} />
            </AuiIf>
            <ThreadPrimitive.Messages>
              {({ message }) => (message.role === 'user' ? <UserMessage /> : <AgentMessage />)}
            </ThreadPrimitive.Messages>
            {working && (
              <p role="status" className="appear mt-4 flex h-6 items-center gap-2 text-caption text-fg-tertiary">
                <Spinner />
                {stopping ? 'Stopping' : 'Working'}
              </p>
            )}
          </>
        }
        footer={
          <>
            {sendError && (
              <Notice tone="failed" className="mb-2">
                {sendError}
              </Notice>
            )}
            <Composer
              busy={busy}
              stopping={stopping}
              reason={reason}
              hasContent={log.length > 0}
              resetting={resetting}
              onReset={() => void onReset()}
              placeholder={pipeline ? 'Ask about this pipeline, or tell it what to do' : 'Ask the app to do something'}
            />
          </>
        }
      />
    </AssistantRuntimeProvider>
  );
}

/** The column: the transcript scrolls; the composer stays at the bottom, with "Jump to latest" above it. */
function ChatLayout({ thread, footer, loading }: { thread?: ReactNode; footer?: ReactNode; loading?: boolean }) {
  if (loading) {
    return (
      <div className="flex h-full min-h-0 flex-col" aria-busy>
        <div className="flex-1" />
        <div className="px-6 pb-4">
          <div className="mx-auto h-[86px] max-w-[640px] rounded-md border border-border-strong bg-bg-subtle" />
        </div>
      </div>
    );
  }
  return (
    <ThreadPrimitive.Root className="flex h-full min-h-0 flex-col">
      <ThreadPrimitive.Viewport className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[688px] flex-1 flex-col px-6 pt-5 pb-6">{thread}</div>
        <ThreadPrimitive.ViewportFooter className="sticky bottom-0 bg-bg px-6 pt-2 pb-4">
          <div className="relative mx-auto max-w-[640px]">
            <ThreadPrimitive.ScrollToBottom asChild>
              <Button
                size="sm"
                className="absolute bottom-full left-1/2 mb-3 -translate-x-1/2 shadow-layer transition-[opacity,translate] duration-180 ease-out disabled:pointer-events-none disabled:translate-y-1 disabled:opacity-0 motion-reduce:disabled:translate-y-0 motion-reduce:duration-120"
              >
                <ArrowDown strokeWidth={1.75} aria-hidden />
                Jump to latest
              </Button>
            </ThreadPrimitive.ScrollToBottom>
            {footer}
          </div>
        </ThreadPrimitive.ViewportFooter>
      </ThreadPrimitive.Viewport>
    </ThreadPrimitive.Root>
  );
}

// ---- Messages ---------------------------------------------------------------------------------------

const USER_CLAMP = 1200;

function UserMessage() {
  const openedAt = useContext(ChatActionsContext)?.openedAt ?? 0;
  const at = useAuiState((state) => state.message.metadata.custom['at'] as number | undefined) ?? 0;
  const text = useAuiState((state) => state.message.content.map((part) => (part.type === 'text' ? part.text : '')).join(''));
  const [expanded, setExpanded] = useState(false);
  const long = text.length > USER_CLAMP || text.split('\n').length > 16;

  return (
    <MessagePrimitive.Root className={cn('flex flex-col items-end pt-6 first:pt-0', at > openedAt && 'appear')}>
      <div className="max-w-[85%] rounded-md bg-bg-muted px-3 py-2 text-body whitespace-pre-wrap text-fg select-text [overflow-wrap:anywhere]">
        <p className={cn(long && !expanded && 'line-clamp-[12]')}>{text}</p>
      </div>
      {long && (
        <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-1 text-caption text-fg-secondary underline underline-offset-2 hover:text-fg">
          {expanded ? 'Show less' : 'Show all'}
        </button>
      )}
    </MessagePrimitive.Root>
  );
}

function AgentMessage() {
  return (
    <MessagePrimitive.Root className="flex min-w-0 flex-col gap-3 pt-6 first:pt-0">
      <MessagePrimitive.Parts>
        {({ part }) => {
          switch (part.type) {
            case 'text':
              return <MarkdownText />;
            case 'reasoning':
              return <Thinking text={part.text} running={part.status.type === 'running'} />;
            case 'data':
              return <DataPart data={part.data as PartData} />;
            default:
              return <></>;
          }
        }}
      </MessagePrimitive.Parts>
    </MessagePrimitive.Root>
  );
}

// ---- Glue -------------------------------------------------------------------------------------------

/** Our messages as assistant-ui sees them. Module-level, so its per-message cache holds. */
function convertMessage(message: ChatMessage): ThreadMessageLike {
  const createdAt = new Date(message.at);
  if (message.role === 'user') {
    return { id: message.id, role: 'user', content: [{ type: 'text', text: message.text }], createdAt, metadata: { custom: { at: message.at } } };
  }
  const content: Array<Exclude<ThreadMessageLike['content'], string>[number]> = message.parts.map((part) => {
    if (part.type === 'text') return { type: 'text', text: part.text };
    if (part.type === 'thinking') return { type: 'reasoning', text: part.text };
    const data: PartData = { part, outcome: part.type === 'permission' ? inferPermission(message, part.request) : null };
    return { type: `data-${part.type}`, id: part.key, data };
  });
  if (message.usage || message.end) {
    const data: PartData = { turn: { model: message.model, usage: message.usage, end: message.end } };
    content.push({ type: 'data-turn', id: 'turn', data });
  }
  return { id: message.id, role: 'assistant', content, createdAt, metadata: { custom: { at: message.at } } };
}

/** Which agent the chat runs on, kept current. */
function useAgents(running: boolean): AgentInfo[] | null {
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  useEffect(() => {
    if (!running) return;
    const stop = listen((event) => {
      if (event.name === 'agents.changed') setAgents(event.payload);
    });
    call('agents.list', {}).then(setAgents, () => {});
    return stop;
  }, [running]);
  return agents;
}

/** Why the user can't send right now, or null when they can. */
function composerReason(
  service: ReturnType<typeof useServiceRunning>,
  info: Omit<ChatInfo, 'items'>,
  agent: AgentInfo | null,
): ReactNode | null {
  if (!service.running) {
    return (
      <span className="flex flex-wrap items-center gap-x-2">
        The background service isn't running.
        <LoadingButton variant="ghost" size="sm" className="h-6 px-1.5 text-caption" loading={service.restarting} onClick={service.restart}>
          Restart
        </LoadingButton>
      </span>
    );
  }
  if (!info.agentId) return `No agent is set up for this chat yet. Choose one on the Agents page (${agentsShortcut}).`;
  if (agent && !agent.installed) return `${agent.name} isn't installed. Set it up on the Agents page (${agentsShortcut}).`;
  if (agent && agent.auth.state === 'signedOut' && agent.connections.length === 0) {
    return `${agent.name} is signed out. Sign in on the Agents page (${agentsShortcut}).`;
  }
  return null;
}
