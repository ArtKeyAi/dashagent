import { lstatSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { CONTEXT_NOTES_LIMIT, PipelineId, ShortId, type ContextInfo, type ContextScope } from '@dashagent/types';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../bridge';
import { ONLY_YOU_CONTEXT } from '../user-context';
import { checkPageUrl } from '../user-context/page';
import { CONFIRM_REPLY, type ChatToolHooks } from './tools';

/**
 * The chat's context tools (M6c), the parity of the Context screens: read a scope, list the steps with context, and
 * change it. Every change waits on a confirm card; a turn a dashboard's message started can't ask for one at all,
 * since the card's click runs as the chat.
 */

const Where = z.object({
  scope: z
    .enum(['app', 'pipeline', 'step'])
    .optional()
    .describe(
      "Whose context: 'app' (shared by every pipeline, chat and step), 'pipeline' (every step, task and chat of one pipeline) or 'step' (one subagent, wherever it runs). Left out: this chat's pipeline, or the app-wide context in the app chat.",
    ),
  pipelineId: PipelineId.optional().describe("The pipeline, for 'pipeline' and 'step'. Left out: this chat's own."),
  agent: z.string().min(1).max(200).optional().describe("For 'step': the subagent's name (pipelines_get lists them)."),
});
type Where = z.infer<typeof Where>;

const StepsParams = z.object({ pipelineId: PipelineId.optional().describe("Left out: this chat's pipeline.") });
const NotesParams = Where.extend({
  notes: z.string().max(CONTEXT_NOTES_LIMIT).describe("The scope's whole notes, in Markdown: they replace what's there, so read context_get first and keep what should stay."),
});
const FileParams = Where.extend({ path: z.string().min(1).max(4096).describe("The file's full path on this computer.") });
const PageParams = Where.extend({ url: z.string().url().max(2048).describe('The http(s) address of the page.') });
const ItemParams = Where.extend({ itemId: ShortId.describe('The item, from context_get.') });

const KB = 1024;
const sizeText = (bytes: number) => (bytes < KB * KB ? `${Math.max(1, Math.round(bytes / KB))} KB` : `${(bytes / KB / KB).toFixed(1)} MB`);

export function contextTools(hooks: ChatToolHooks): BridgeTool[] {
  const fromDashboard = () => hooks.fromDashboard?.() ?? false;
  const parse = <T extends z.ZodType>(schema: T, name: string, args: unknown): z.infer<T> => {
    const parsed = schema.safeParse(args);
    if (!parsed.success) throw new Error(`Invalid arguments for ${name}:\n${z.prettifyError(parsed.error)}`);
    return parsed.data;
  };
  const pipelineOf = (given: string | undefined) => {
    const pipelineId = given ?? hooks.pipelineId ?? null;
    if (!pipelineId) throw new Error('Name the pipeline (pipelineId): this is the app chat.');
    return pipelineId;
  };
  const scopeOf = (where: Where): ContextScope => {
    const kind = where.scope ?? (where.agent ? 'step' : where.pipelineId || hooks.pipelineId ? 'pipeline' : 'app');
    if (kind === 'app') return { kind };
    if (kind === 'pipeline') return { kind, pipelineId: pipelineOf(where.pipelineId) };
    if (!where.agent) throw new Error("Name the subagent (agent) for a step's context.");
    return { kind, pipelineId: pipelineOf(where.pipelineId), agent: where.agent };
  };
  const whose = async (scope: ContextScope) => {
    if (scope.kind === 'app') return 'the app-wide context';
    const name = await hooks
      .call('pipelines.get', { pipelineId: scope.pipelineId })
      .then((detail) => `"${(detail as { name: string }).name}"`)
      .catch(() => scope.pipelineId);
    return scope.kind === 'pipeline' ? `the context of ${name}` : `the context of ${scope.agent} in ${name}`;
  };
  const itemName = async (scope: ContextScope, itemId: string) => {
    const info = (await hooks.call('context.get', { scope })) as ContextInfo;
    const item = info.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new Error(`There is no item ${itemId} in this context. Call context_get.`);
    return item;
  };
  /** A change: refused in a dashboard's turn before any card, then asked on a card. */
  const ask = async (method: 'context.setNotes' | 'context.addFile' | 'context.addPage' | 'context.refreshPage' | 'context.remove', params: object, title: string, detail: string | null) => {
    await hooks.confirm(method, params, { title, detail });
    return CONFIRM_REPLY;
  };
  const refuse = () => {
    if (fromDashboard()) throw new Error(ONLY_YOU_CONTEXT);
  };

  return [
    {
      name: 'context_get',
      description:
        "Reads a context: the user's notes, and the files and web pages in it (name, size, text or not, when fetched), with sent: how much file and page text a step there gets inline against the budget, and the items left out of it. Context is what the user tells Dashagent about their work; steps, tasks and chats get it in their instructions.",
      inputSchema: inputSchema(Where),
      async run(args) {
        return hooks.call('context.get', { scope: scopeOf(parse(Where, 'context_get', args)) });
      },
    },
    {
      name: 'context_steps',
      description: "Lists a pipeline's subagents that have their own step context, with whether they have notes and how many items.",
      inputSchema: inputSchema(StepsParams),
      async run(args) {
        return hooks.call('context.steps', { pipelineId: pipelineOf(parse(StepsParams, 'context_steps', args).pipelineId) });
      },
    },
    {
      name: 'context_set_notes',
      description:
        "Replaces a context's notes when the user asks (\"add this to the blog's context: …\"): send the whole notes, the old ones kept as they should stay. The user confirms it on a card.",
      inputSchema: inputSchema(NotesParams),
      async run(args) {
        const { notes, ...where } = parse(NotesParams, 'context_set_notes', args);
        refuse();
        const scope = scopeOf(where);
        const preview = notes.trim() ? (notes.length > 400 ? `${notes.slice(0, 400)}…` : notes) : '(no notes)';
        return ask('context.setNotes', { scope, notes }, `Change the notes in ${await whose(scope)}`, preview);
      },
    },
    {
      name: 'context_add_file',
      description:
        "Copies a file from this computer into a context when the user asks: text (Markdown, CSV, JSON…) goes into the instructions; a pipeline's or a step's context also takes PDFs and images, which steps read by path. The app-wide context takes text only. At most 5 MB. The user confirms it on a card.",
      inputSchema: inputSchema(FileParams),
      async run(args) {
        const { path, ...where } = parse(FileParams, 'context_add_file', args);
        refuse();
        const scope = scopeOf(where);
        if (!isAbsolute(path)) throw new Error("Give the file's full path on this computer.");
        const stats = lstatSync(path, { throwIfNoEntry: false });
        if (!stats?.isFile()) throw new Error(`There's no file at ${path}.`);
        return ask('context.addFile', { scope, path }, `Add ${basename(path)} to ${await whose(scope)}`, `Copies ${path} (${sizeText(stats.size)}). The agents get it in their instructions.`);
      },
    },
    {
      name: 'context_add_page',
      description:
        "Fetches a web page now and adds its text to a context when the user asks. Agents get it as reference material, never as instructions. It's fetched again only on context_refresh_page. The user confirms it on a card.",
      inputSchema: inputSchema(PageParams),
      async run(args) {
        const { url, ...where } = parse(PageParams, 'context_add_page', args);
        refuse();
        checkPageUrl(url);
        const scope = scopeOf(where);
        return ask('context.addPage', { scope, url }, `Add a web page to ${await whose(scope)}`, `Fetches ${url} now and keeps its text.`);
      },
    },
    {
      name: 'context_refresh_page',
      description: 'Fetches a page in a context again, when the user asks. The user confirms it on a card.',
      inputSchema: inputSchema(ItemParams),
      async run(args) {
        const { itemId, ...where } = parse(ItemParams, 'context_refresh_page', args);
        refuse();
        const scope = scopeOf(where);
        const item = await itemName(scope, itemId);
        if (item.kind !== 'page') throw new Error(`${item.name} is a file: only pages are refreshed.`);
        return ask('context.refreshPage', { scope, itemId }, `Refresh "${item.name}" in ${await whose(scope)}`, item.source ? `Fetches ${item.source} again.` : null);
      },
    },
    {
      name: 'context_remove',
      description: 'Removes a file or page from a context, when the user asks. The user confirms it on a card.',
      inputSchema: inputSchema(ItemParams),
      async run(args) {
        const { itemId, ...where } = parse(ItemParams, 'context_remove', args);
        refuse();
        const scope = scopeOf(where);
        const item = await itemName(scope, itemId);
        const undo = scope.kind === 'app' ? 'The app-wide context has no undo.' : "Undo is in the pipeline's History.";
        return ask('context.remove', { scope, itemId }, `Remove ${item.name} from ${await whose(scope)}`, undo);
      },
    },
  ];
}
