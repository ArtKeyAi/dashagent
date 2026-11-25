import type { ChatId } from '@dashagent/types';
import { createContext, useContext } from 'react';
import type { PermissionState } from '@/components/cards/permission-card';
import type { QuestionState } from '@/components/cards/question-card';

/**
 * What the transcript doesn't record: answers on their way, answers given in this session, and why one failed.
 * Keyed by request id. The transcript wins when it says a request was withdrawn.
 */
export type Answer =
  | { type: 'permission'; state: PermissionState; note?: string; error?: string | null }
  | { type: 'question'; state: QuestionState; answers?: Record<string, string>; error?: string | null }
  | { type: 'confirm'; sending: 'confirm' | 'cancel' | null; error: string | null };

export interface ChatActions {
  chatId: ChatId;
  /** The chat's agent, for example "Claude Code". */
  agentName: string;
  /** Items newer than this arrived while the chat was open, so they animate in; saved history appears at once. */
  openedAt: number;
  answers: ReadonlyMap<string, Answer>;
  /** The transcript records answers (`answer` items), so nothing about an answer is guessed. */
  recordsAnswers: boolean;
  answerPermission: (requestId: string, decision: 'allow' | 'deny', note?: string) => void;
  answerQuestion: (requestId: string, answers: Record<string, string>) => void;
  answerConfirm: (requestId: string, ok: boolean) => void;
}

export const ChatActionsContext = createContext<ChatActions | null>(null);

export function useChatActions(): ChatActions {
  const actions = useContext(ChatActionsContext);
  if (!actions) throw new Error('useChatActions needs a ChatThread.');
  return actions;
}
