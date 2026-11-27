// The frame side of the harness: the real runtime, then the dashboard, handed over the way a compiled dashboard
// script does it (`window.__dashagent.mount`). Each app loads on its own, so one that doesn't compile (a template
// mid-rewrite) leaves the others working.
import '../src/kit.css';
import type { ComponentType } from 'react';
import { mount } from '../src/runtime';

const apps: Record<string, () => Promise<ComponentType>> = {
  template: () => import('../template/App').then((module) => module.default),
  tailored: () => import('./tailored').then((module) => module.TailoredApp),
  seo: () => import('../../pipeline/examples/seo/dashboard/App').then((module) => module.default),
  kit: () => import('./kit').then((module) => module.KitApp),
};

const app = new URLSearchParams(location.search).get('app') ?? 'template';
(apps[app] ?? apps.template!)().then(mount, (error: unknown) => console.error(`The harness couldn't load the ${app} dashboard`, error));
