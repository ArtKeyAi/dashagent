import type { ChatItem } from '@dashagent/types';
import { cn, Kbd, LoadingButton, Notice, Spinner, Textarea } from '@dashagent/ui';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { ask } from '../../react/actions';
import { useChat } from '../../react/hooks';
import { SendIcon } from '../icons';
import { Markdown } from '../markdown';
import { errorMessage, modKey } from './util';

interface Exchange {
  question: string | null;
  reply: string;
  /** The tool the agent is using now. */
  tool: string | null;
  /** The agent asked for permission or a choice: that's answered in the chat. */
  waiting: boolean;
  notice: { level: 'info' | 'error'; text: string } | null;
}

/** The chat's latest question and the agent's answer so far, folded from its items. */
export function latestExchange(items: readonly ChatItem[]): Exchange {
  let exchange: Exchange = { question: null, reply: '', tool: null, waiting: false, notice: null };
  for (const item of items) {
    switch (item.type) {
      case 'user':
        exchange = { question: item.text, reply: '', tool: null, waiting: false, notice: null };
        break;
      case 'notice':
        exchange = { ...exchange, notice: { level: item.level, text: item.text } };
        break;
      case 'answer':
        exchange = { ...exchange, waiting: false };
        break;
      case 'agent': {
        const event = item.event;
        if (event.type === 'text') exchange = { ...exchange, reply: exchange.reply + event.delta };
        else if (event.type === 'tool') exchange = { ...exchange, tool: event.status === 'running' ? event.title : exchange.tool };
        else if (event.type === 'permission' || event.type === 'question') exchange = { ...exchange, waiting: true };
        else if (event.type === 'requestCancelled') exchange = { ...exchange, waiting: false };
        else if (event.type === 'turnEnd' || event.type === 'exit') exchange = { ...exchange, tool: null, waiting: false };
        break;
      }
      default:
        break;
    }
  }
  return exchange;
}

/**
 * Ask the pipeline's agent from the dashboard: a message box (Ctrl+Enter sends) and the latest answer, compact. The
 * message goes to the pipeline's chat, marked as coming from the dashboard, where the whole conversation stays.
 */
export function AgentBox({ placeholder = 'Ask the pipeline’s agent to do something' }: { placeholder?: string }) {
  const fieldId = useId();
  const chat = useChat();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = chat.data?.items;
  const exchange = useMemo(() => latestExchange(items ?? []), [items]);
  const busy = chat.data?.busy ?? false;
  const filled = text.trim().length > 0;

  const send = async () => {
    const message = text.trim();
    if (!message || sending) return;
    setSending(true);
    setError(null);
    try {
      await ask({ text: message });
      setText('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(false);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {exchange.question ? (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="rounded-sm bg-bg-muted px-3 py-2">
            {/* Clamped inside the padding, so a fourth line never peeks into it. */}
            <p className="line-clamp-3 text-body text-fg [overflow-wrap:anywhere] select-text" title={exchange.question}>
              {exchange.question}
            </p>
          </div>
          {exchange.reply.trim() && (
            <div className="max-h-72 overflow-y-auto pr-1">
              <Markdown>{exchange.reply}</Markdown>
            </div>
          )}
          {busy && (
            <p className="flex min-w-0 items-center gap-2 text-caption text-fg-tertiary">
              <Spinner />
              <span className="truncate">{exchange.waiting ? 'Waiting for you in the chat' : (exchange.tool ?? 'Working')}</span>
            </p>
          )}
          {exchange.notice && (
            <Notice tone={exchange.notice.level === 'error' ? 'failed' : 'neutral'}>{exchange.notice.text}</Notice>
          )}
        </div>
      ) : (
        <p className="text-caption text-fg-secondary">
          The agent works in the pipeline’s folder with its rules, skills and keys. The whole conversation stays in the chat.
        </p>
      )}

      <div>
        <label htmlFor={fieldId} className="sr-only">
          Message to the pipeline’s agent
        </label>
        <Textarea
          id={fieldId}
          value={text}
          rows={2}
          maxLength={20000}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKey}
          className="min-h-16"
        />
        <div className="mt-2 flex items-center justify-end gap-3">
          <span className="text-caption text-fg-tertiary">
            <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd>
          </span>
          <LoadingButton
            variant={filled ? 'primary' : 'secondary'}
            loading={sending}
            disabled={!filled}
            onClick={() => void send()}
            className={cn('transition-colors duration-120 ease-out')}
          >
            <SendIcon aria-hidden />
            Send
          </LoadingButton>
        </div>
      </div>
      {error && <Notice tone="failed">Couldn't send it: {error}</Notice>}
    </div>
  );
}
