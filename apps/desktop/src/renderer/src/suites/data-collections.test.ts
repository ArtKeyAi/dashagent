import type { DeclaredCollection, InputField } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { dataCollections } from './data-collections';

const field = (id: string, type: InputField['type'] = 'text'): InputField => ({ id, type, title: id, description: null, required: false, default: null, options: [] });
const posts: DeclaredCollection = { name: 'posts', title: 'Posts', description: null, key: 'slug', fields: [field('slug')] };

describe('dataCollections', () => {
  it('lists the recorded outcomes after the declared collections, and only when outcome fields are declared', () => {
    expect(dataCollections({ collections: [posts] })).toEqual([posts]);
    const listed = dataCollections({ collections: [posts], outcomes: [field('replied', 'toggle')] });
    expect(listed.map((c) => c.name)).toEqual(['posts', 'outcomes']);
    expect(listed[1]?.fields.map((f) => f.id)).toEqual(['replied']);
    expect(dataCollections({ outcomes: [field('replied', 'toggle')] }).map((c) => c.name)).toEqual(['outcomes']);
  });
});
