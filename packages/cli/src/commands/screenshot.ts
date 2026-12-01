import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const screenshotCommand: Command = {
  name: 'screenshot',
  summary: 'Save a PNG of a dashboard page, as the dev page shows it.',
  usage: 'dashagent screenshot [folder] [--page <id>] [--data demo|empty|worst] [--width <px>] [--height <px>] [--theme light|dark] [--out <file>]',
  details:
    'Uses the running dev server, or starts a short-lived one. Drives Edge or Chrome (already on the machine) headless, waits for the dashboard to be ready, opens the page and writes the PNG. Open the file to look at it.',
  flags: {
    page: { type: 'string', value: '<id>', description: "The page's id in App.tsx's pages list. Default: the first." },
    data: { type: 'string', value: '<choice>', description: 'demo, empty or worst.' },
    width: { type: 'string', value: '<px>', description: 'Default 1280.' },
    height: { type: 'string', value: '<px>', description: 'Default 800.' },
    theme: { type: 'string', value: '<theme>', description: 'light (default) or dark.' },
    out: { type: 'string', value: '<file>', description: 'Default: .dashagent-dev/screenshots/<page>-<data>.png.' },
  },
  output: { file: 'The PNG, absolute.', page: 'The page shown.', errors: 'Errors the dashboard logged while loading.' },
  exits: {
    [EXIT.ok]: 'Saved.',
    [EXIT.problems]: 'Saved, but the dashboard logged errors.',
    [EXIT.environment]: 'No Edge or Chrome found, or the dashboard never got ready.',
  },
  run: notBuilt('screenshot'),
};
