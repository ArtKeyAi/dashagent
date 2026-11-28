import type { CollectionInfo, InputField, PipelineInfo, WorkflowInfo } from '@dashagent/dashboard';
import { describe, expect, it } from 'vitest';
import { plan } from '../template/model';

// The template's layout (`template/model.ts`). It lives here, not under `template/`, because every file there is
// copied into a Created pipeline's dashboard.

const field = (id: string, type: InputField['type'] = 'text', required = false): InputField => ({
  id,
  type,
  title: id,
  description: null,
  required,
  default: null,
  options: [],
});

const collection = (name: string, key: string | null, fields: InputField[]): CollectionInfo => ({ name, title: name, key, fields, count: 0, updatedAt: null });

const workflow = (id: string, inputs: InputField[]): WorkflowInfo => ({
  id,
  title: id,
  description: null,
  kind: 'steps',
  inputs,
  steps: [],
  agents: [],
  maxTurns: null,
  outputs: [],
});

const pipelineOf = (collections: CollectionInfo[], workflows: WorkflowInfo[]) => ({ collections, workflows, steps: [] }) as unknown as PipelineInfo;

const rowActions = (layout: ReturnType<typeof plan>) =>
  Object.fromEntries(layout.collections.map((item) => [item.collection.name, item.rowActions.map((action) => action.id)]));

describe('row actions', () => {
  it("are the workflows a row's fields fill, not only the ones that take its key", () => {
    const keywords = collection('keywords', null, [field('keyword'), field('volume', 'number')]);
    const layout = plan(
      pipelineOf(
        [keywords],
        [
          workflow('write-blog', [field('keyword', 'text', true), field('tone')]),
          workflow('find-keywords', [field('topic')]),
          workflow('write-brief', [field('keyword', 'text', true), field('audience', 'text', true)]),
          workflow('rank', [field('volume', 'toggle', true)]),
        ],
      ),
    );
    expect(rowActions(layout)).toEqual({ keywords: ['write-blog'] });
  });

  it('go to the collections whose key the workflow takes, when several rows could fill it', () => {
    const posts = collection('posts', 'slug', [field('slug', 'text', true), field('url')]);
    const backlinks = collection('backlinks', 'url', [field('url', 'text', true)]);
    const layout = plan(pipelineOf([posts, backlinks], [workflow('outreach', [field('url', 'text', true)]), workflow('write-post', [field('slug', 'text', true)])]));
    expect(rowActions(layout)).toEqual({ posts: ['write-post'], backlinks: ['outreach'] });
  });
});
