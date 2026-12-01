import type { Command } from '../command';
import { APP_NAME } from '../names';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const openCommand: Command = {
  name: 'open',
  summary: `Open the suite in ${APP_NAME} with developer mode: each save is pulled in and the dashboard reloads.`,
  usage: 'dashagent open [folder]',
  details: `Sends a dashagent://dev link to the installed app, which asks the person to confirm. The first time, the app imports the folder through its review. Then developer mode pulls each save in; a change to gates, keys, domains or MCP servers waits in the app's review for a click. The app writes what the person sees to .dashagent-dev/app-log.jsonl (read it with "dashagent log --app").`,
  flags: {},
  output: { link: 'The link sent.', log: "The app's log file, absolute." },
  exits: { [EXIT.ok]: 'Sent to the app.', [EXIT.environment]: `${APP_NAME} isn't installed, or no suite found.` },
  run: notBuilt('open'),
};
