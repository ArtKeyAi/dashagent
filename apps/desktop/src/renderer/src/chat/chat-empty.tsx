import { useAui } from '@assistant-ui/react';
import { MessageSquare } from 'lucide-react';
import { Kbd } from '@dashagent/ui';

const appExamples = ['Which of my agents are ready to run suites?', 'Run the sample suite', 'Add my OpenAI key'];
const suiteExamples = ['Run it now', 'What did the last run change?', 'Undo the last run'];

/**
 * A chat with nothing in it yet: what it can do, and a few prompts that fill the message box (they don't send,
 * so the user can edit them first).
 */
export function ChatEmpty({ suite, disabled }: { suite: boolean; disabled: boolean }) {
  const aui = useAui();
  const examples = suite ? suiteExamples : appExamples;

  const fill = (text: string) => {
    aui.composer.setText(text);
    const input = document.querySelector<HTMLTextAreaElement>('[data-chat-composer] textarea');
    input?.focus();
    input?.setSelectionRange(text.length, text.length);
  };

  return (
    <div className="my-auto flex flex-col items-center py-10 text-center">
      <MessageSquare className="size-5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      <h2 className="mt-4 text-title-sm text-balance text-fg">{suite ? 'Chat with this suite' : 'Ask for anything the app can do'}</h2>
      <p className="mt-1 max-w-[400px] text-body text-balance text-fg-secondary">
        {suite
          ? 'Run it, change its workflows, or ask about its outputs. Its runs and their approvals show in the Agents panel.'
          : 'Your agent can run and change suites, set up agents, and manage keys and MCP servers. It asks before anything that deletes.'}
      </p>
      <ul aria-label="Example prompts" className="mt-6 flex w-full max-w-[400px] flex-col gap-1.5">
        {examples.map((example) => (
          <li key={example}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => fill(example)}
              className="pressable flex h-9 w-full min-w-0 items-center rounded-sm border border-border px-3 text-left text-body text-fg-secondary transition-colors duration-120 ease-out enabled:hover:bg-bg-muted enabled:hover:text-fg disabled:text-fg-disabled"
            >
              <span className="truncate">{example}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex items-center gap-1.5 text-caption text-fg-tertiary">
        Pick one to edit it, or type your own. <Kbd>Enter</Kbd> sends.
      </p>
    </div>
  );
}
