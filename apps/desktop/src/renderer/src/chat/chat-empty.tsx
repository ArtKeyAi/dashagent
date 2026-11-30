import { useAui } from '@assistant-ui/react';
import type { ChatId, SuiteDetail, SuiteSummary } from '@dashagent/types';
import { MessageSquare } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import { cn, Kbd } from '@dashagent/ui';
import { call } from '@/lib/data';
import { ChatActionsContext } from './chat-context';

/** Always three, so the list holds its height while the state that picks them loads. */
const COUNT = 3;

const ready = 'Which of my agents are ready to run suites?';
const importOne = 'Import a workflow from GitHub as a suite';

/** The app chat's prompts: getting started with no suites, then running and following the ones there are. */
function appPrompts(suites: SuiteSummary[]): string[] {
  const runnable = suites.filter((suite) => suite.problems.length === 0);
  if (runnable.length === 0) return [importOne, ready, 'Add my OpenAI key'];
  // The suite run most recently, else the first one.
  const recent = [...runnable].sort((a, b) => (b.lastRunAt ?? 0) - (a.lastRunAt ?? 0))[0]!;
  if (recent.lastRunAt === null) return [`Run ${recent.name} now`, ready, importOne];
  return ['What’s waiting for my approval?', `Run ${recent.name} now`, `Schedule ${recent.name} every weekday at 09:00`];
}

/** "Status" reads as "status" mid-sentence; "URL" stays as it is. */
const midSentence = (title: string) => (/^[A-Z][a-z]/.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title);

/** A change to a Created suite's dashboard, named from its own data when it has some. */
function dashboardPrompt(suite: SuiteDetail): string {
  const collection = suite.declares.collections?.[0];
  if (collection) {
    const choice = collection.fields.find((field) => field.type === 'choice');
    if (choice) return `Add a ${midSentence(choice.title)} filter to the ${collection.title} table`;
    const number = collection.fields.find((field) => field.type === 'number');
    if (number) return `Add a chart of ${midSentence(number.title)} to the dashboard’s home page`;
  }
  return 'Add a page to the dashboard that shows what the last run made';
}

/**
 * A suite chat's prompts, by where the suite is: no runs yet (run it, understand it), runs to look back on, and a
 * dashboard to change (Created) or to make (not yet).
 */
function suitePrompts(suite: SuiteDetail): string[] {
  const ran = suite.lastRunAt !== null;
  if (suite.declares.hasDashboard) {
    return ran ? ['What did the last run change?', dashboardPrompt(suite), 'Run it now'] : ['Run it now', dashboardPrompt(suite), 'Explain what each page of the dashboard shows'];
  }
  return ran ? ['Run it now', 'What did the last run change?', 'Create a dashboard for this suite'] : ['Run it now', 'Explain what this suite does, step by step', 'Create a dashboard for this suite'];
}

/** What the chat suggests, from the suites as they are now. Null while it reads them. */
function usePrompts(chatId: ChatId | null): string[] | null {
  const [prompts, setPrompts] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    const done = (next: string[]) => live && setPrompts(next.slice(0, COUNT));
    if (chatId === null || chatId === 'app') {
      call('suites.list', {}).then(
        (suites) => done(appPrompts(suites)),
        () => done([ready, importOne, 'Add my OpenAI key']),
      );
    } else {
      call('suites.get', { suiteId: chatId }).then(
        (suite) => done(suitePrompts(suite)),
        () => done(['Run it now', 'Explain what this suite does, step by step', 'What did the last run change?']),
      );
    }
    return () => {
      live = false;
    };
  }, [chatId]);
  return prompts;
}

/**
 * A chat with nothing in it yet: what it can do, and a few prompts that fit the suites as they are (none yet, no runs
 * yet, a dashboard to change). They fill the message box without sending, so the user can edit them first.
 */
export function ChatEmpty({ suite, disabled }: { suite: boolean; disabled: boolean }) {
  const aui = useAui();
  const chatId = useContext(ChatActionsContext)?.chatId ?? null;
  const prompts = usePrompts(chatId);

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
          ? 'Run it, change its workflows, or ask about its outputs. Its runs show in History, and in the Agents panel while they work or wait for you.'
          : 'Your agent can import, run and change suites, set up agents, and manage keys and MCP servers. It asks before anything that deletes.'}
      </p>
      <ul aria-label="Example prompts" aria-busy={prompts === null || undefined} className="mt-6 flex w-full max-w-[400px] flex-col gap-1.5">
        {(prompts ?? Array.from({ length: COUNT }, () => null)).map((prompt, index) => (
          <li key={prompt ?? index} className={cn(prompt === null ? 'invisible' : 'appear')}>
            <button
              type="button"
              disabled={disabled || prompt === null}
              onClick={() => prompt && fill(prompt)}
              title={prompt ?? undefined}
              className="pressable flex h-9 w-full min-w-0 items-center rounded-sm border border-border px-3 text-left text-body text-fg-secondary transition-colors duration-120 ease-out enabled:hover:bg-bg-muted enabled:hover:text-fg disabled:text-fg-disabled"
            >
              <span className="truncate">{prompt}</span>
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
