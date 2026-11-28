import {
  BookIcon,
  BriefcaseIcon,
  CalendarIcon,
  DocumentIcon,
  EyeIcon,
  FileDiffIcon,
  GlobeIcon,
  ImageIcon,
  LightbulbIcon,
  LinkIcon,
  MailIcon,
  NewspaperIcon,
  TableIcon,
  TagIcon,
  TrendingUpIcon,
  UsersIcon,
  type CollectionInfo,
  type InputField,
  type PipelineInfo,
  type WorkflowInfo,
} from '@dashagent/dashboard';

/**
 * How the template lays a pipeline out, worked out at run time from `usePipeline()` (nothing here names a step,
 * workflow or collection): a page per collection, its row and page actions, the workflows left for the first page,
 * and the folders the steps write documents to. Plain functions, so a dashboard built from this template can keep
 * using them as its pages change.
 */

/** The reserved collection of recorded outcomes: not a page of its own. */
const OUTCOMES = 'outcomes';

export interface CollectionPlan {
  collection: CollectionInfo;
  /** Workflows a row can start (`rowStarts`): a button on each row, filled from the row. */
  rowActions: WorkflowInfo[];
  /** Workflows about the collection's data (by name): buttons at the top of its page. */
  actions: WorkflowInfo[];
}

export interface Plan {
  collections: CollectionPlan[];
  /** Workflows that belong to no collection: on the first page. */
  general: WorkflowInfo[];
  /** Where the steps write their documents, as globs (`notes/**`), outermost first. */
  documents: string[];
}

const STOP = new Set(['a', 'an', 'and', 'by', 'each', 'for', 'from', 'in', 'into', 'its', 'new', 'of', 'on', 'or', 'the', 'their', 'to', 'with']);

/** Lowercase words, singular, without the little ones: "Check rankings" → check, ranking. */
function words(...texts: Array<string | null | undefined>): string[] {
  return texts
    .flatMap((text) => (text ?? '').toLowerCase().split(/[^a-z0-9]+/))
    .filter((word) => word.length > 1 && !STOP.has(word))
    .map((word) => (word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word));
}

/** How much a workflow's name is about a collection: its own name counts twice, its fields' names once. */
function affinity(workflow: WorkflowInfo, collection: CollectionInfo): number {
  const said = new Set(words(workflow.id, workflow.title));
  const own = new Set(words(collection.name, collection.title));
  const fields = new Set(words(...collection.fields.flatMap((field) => [field.id, field.title])));
  let score = 0;
  for (const word of said) score += own.has(word) ? 2 : fields.has(word) ? 1 : 0;
  return score;
}

/** A step's output path as the glob of the folder it's in (`notes/ideas.md` → `notes/**`), or the file at the top. */
function outputGlob(path: string): string {
  const parts = path.replaceAll('\\', '/').replace(/^\.\//, '').split('/');
  // A templated or wildcard part (`posts/{{inputs.slug}}.md`) means the folder before it.
  const fixed = parts.findIndex((part) => /[{*?[]/.test(part));
  const folder = parts.slice(0, fixed === -1 ? parts.length - 1 : fixed);
  if (folder.length === 0) return fixed === -1 ? parts.join('/') : '**';
  return `${folder.join('/')}/**`;
}

/** The folders every workflow's steps declare outputs in, nested ones folded into their parent. */
export function documentGlobs(pipeline: PipelineInfo): string[] {
  const paths = [
    ...pipeline.steps.flatMap((step) => step.outputs),
    ...pipeline.workflows.flatMap((workflow) => [...workflow.outputs, ...workflow.steps.flatMap((step) => step.outputs)]),
  ];
  const globs = [...new Set(paths.map(outputGlob))].sort((a, b) => a.length - b.length);
  return globs.filter((glob, index) => !globs.slice(0, index).some((outer) => outer.endsWith('/**') && glob.startsWith(outer.slice(0, -2))));
}

/** Whether a row's field can fill an input, as `inputsFromRecord` reads a row: the same id and a value that fits. */
function fills(field: InputField, input: InputField): boolean {
  if (field.id !== input.id) return false;
  switch (input.type) {
    case 'text':
    case 'longText':
      return field.type !== 'toggle';
    case 'number':
    case 'toggle':
      return field.type === input.type;
    case 'choice':
      return field.type === 'choice' || field.type === 'text';
  }
}

const takesKey = (workflow: WorkflowInfo, collection: CollectionInfo) => collection.key !== null && workflow.inputs.some((input) => input.id === collection.key);

/**
 * Whether a collection's row can start a workflow: the workflow takes the row's key, or the row's fields fill every
 * one of its required inputs (a keyword row starts "Write blog", whose one required input is `keyword`). A workflow
 * that needs nothing from a row isn't a row's action.
 */
export function rowStarts(workflow: WorkflowInfo, collection: CollectionInfo): boolean {
  if (takesKey(workflow, collection)) return true;
  const required = workflow.inputs.filter((input) => input.required);
  return required.length > 0 && required.every((input) => collection.fields.some((field) => fills(field, input)));
}

/**
 * The collections whose rows start a workflow. When several can, the ones whose key it takes win: Pitch takes a
 * backlink's page, though a post has an address field of the same name.
 */
function rowCollections(workflow: WorkflowInfo, collections: CollectionInfo[]): CollectionInfo[] {
  const starting = collections.filter((collection) => rowStarts(workflow, collection));
  const keyed = starting.filter((collection) => takesKey(workflow, collection));
  return keyed.length > 0 ? keyed : starting;
}

export function plan(pipeline: PipelineInfo): Plan {
  const collections = pipeline.collections.filter((collection) => collection.name !== OUTCOMES);
  const plans: CollectionPlan[] = collections.map((collection) => ({ collection, rowActions: [], actions: [] }));
  for (const workflow of pipeline.workflows) {
    const starting = rowCollections(workflow, collections);
    for (const item of plans) if (starting.includes(item.collection)) item.rowActions.push(workflow);
  }
  const general: WorkflowInfo[] = [];
  for (const workflow of pipeline.workflows) {
    if (plans.some((item) => item.rowActions.includes(workflow))) continue;
    let best: CollectionPlan | null = null;
    let score = 0;
    for (const item of plans) {
      const next = affinity(workflow, item.collection);
      if (next > score) [best, score] = [item, next];
    }
    if (best) best.actions.push(workflow);
    else general.push(workflow);
  }
  // Where there are collections, a named workflow leads the first page and the catch-all default comes last.
  if (plans.length > 0) general.sort((a, b) => Number(a.id === 'default') - Number(b.id === 'default'));
  return { collections: plans, general, documents: documentGlobs(pipeline) };
}

/**
 * A workflow's button label: its title, which names what it does ("Pitch a backlink"). The default workflow is
 * titled after the pipeline, so it gets a verb instead: "New request" when it takes a request, otherwise "Start".
 */
export function actionLabel(workflow: WorkflowInfo): string {
  if (workflow.id !== 'default') return workflow.title;
  return workflow.inputs.some((input) => input.id === 'request') ? 'New request' : 'Start';
}

/** The most columns a collection's table shows; its details sheet shows every field. */
const COLUMNS = 5;

/**
 * The fields a collection's table shows, in their order: no long text, and no key when a title or name says what the
 * row is (a slug beside its title is noise). The table keeps room for the row's actions.
 */
export function tableFields(collection: CollectionInfo): string[] {
  const named = collection.fields.some((field) => (field.id === 'title' || field.id === 'name') && field.id !== collection.key);
  return collection.fields
    .filter((field) => field.type !== 'longText' && !(named && field.id === collection.key))
    .slice(0, COLUMNS)
    .map((field) => field.id);
}

/** The ids of a page: a collection's is its name, so it can't clash with the template's own pages. */
export const collectionPageId = (collection: CollectionInfo) => `collection-${collection.name}`;

const ICONS: Array<[string[], typeof TableIcon]> = [
  [['post', 'article', 'blog', 'newsletter', 'story'], NewspaperIcon],
  [['backlink', 'link', 'url', 'page', 'site', 'domain'], LinkIcon],
  [['ranking', 'rank', 'keyword', 'serp', 'metric', 'stat', 'growth', 'trend'], TrendingUpIcon],
  [['view', 'visit', 'traffic', 'impression'], EyeIcon],
  [['topic', 'idea', 'brief', 'insight'], LightbulbIcon],
  [['contract', 'document', 'doc', 'report', 'file', 'agreement', 'nda', 'invoice'], DocumentIcon],
  [['redline', 'change', 'revision', 'edit', 'diff'], FileDiffIcon],
  [['playbook', 'policy', 'rule', 'guide', 'clause', 'knowledge'], BookIcon],
  [['contact', 'lead', 'customer', 'client', 'person', 'people', 'user', 'team', 'candidate', 'vendor', 'prospect'], UsersIcon],
  [['email', 'mail', 'message', 'pitch', 'outreach', 'reply'], MailIcon],
  [['event', 'meeting', 'schedule', 'deadline', 'date'], CalendarIcon],
  [['tag', 'label', 'category', 'segment'], TagIcon],
  [['image', 'photo', 'asset', 'design', 'creative'], ImageIcon],
  [['market', 'region', 'country', 'locale', 'language'], GlobeIcon],
  [['deal', 'project', 'case', 'matter', 'job', 'opportunity'], BriefcaseIcon],
];

/** An icon for a collection's page, from its name; a table when nothing fits. */
export function collectionIcon(collection: CollectionInfo): typeof TableIcon {
  const said = words(collection.name, collection.title);
  return ICONS.find(([names]) => names.some((name) => said.includes(name)))?.[1] ?? TableIcon;
}
