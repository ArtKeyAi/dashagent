import type { Command } from '../command';
import { APP_NAME, DEEP_LINK_SCHEME } from '../names';
import { CliError, EXIT } from '../output';
import { devPaths, findProject } from '../project';
import { runProcess, type Ran } from '../spawn';

export const openCommand: Command = {
  name: 'open',
  summary: `Open the suite in ${APP_NAME} with developer mode: each save is pulled in and the dashboard reloads.`,
  usage: 'dashagent open [folder]',
  details: `Sends a dashagent://dev link to the installed app, which asks the person to confirm. The first time, the app imports the folder through its review. Then developer mode pulls each save in; a change to gates, keys, domains or MCP servers waits in the app's review for a click. The app writes what the person sees to .dashagent-dev/app-log.jsonl (read it with "dashagent log --app").`,
  flags: {},
  output: { link: 'The link sent.', log: "The app's log file, absolute." },
  exits: { [EXIT.ok]: 'Sent to the app.', [EXIT.environment]: `${APP_NAME} isn't installed, or no suite found.` },
  async run({ positionals, cwd }) {
    const project = findProject(cwd, positionals[0]);
    const link = devLink(project.suite);
    const log = devPaths(project).appLog;
    const ran = await openDeps.launch(link);
    if (ran.code !== 0) {
      const why = ran.missing ? 'the system has no program to open links with' : (ran.stderr.trim() || `it exited with ${ran.code}`);
      throw new CliError(EXIT.environment, `Couldn't hand the link to ${APP_NAME}: ${why}.`, `Install ${APP_NAME} and open it once, so it registers ${DEEP_LINK_SCHEME}:// links; then run this again.`);
    }
    return {
      code: EXIT.ok,
      data: { link, log },
      text: `Sent ${link} to ${APP_NAME}: confirm it there. What the app shows is logged to ${log} ("dashagent log --app").`,
    };
  },
};

/** `dashagent://dev?folder=<the suite folder, absolute>`. */
export const devLink = (folder: string) => `${DEEP_LINK_SCHEME}://dev?folder=${encodeURIComponent(folder)}`;

/** Hands a link to the system, which opens the app registered for its scheme. */
function launchUrl(url: string): Promise<Ran> {
  // `start`'s first quoted argument is the window title. The link is quoted for cmd and holds no `"` (it's encoded).
  if (process.platform === 'win32') return runProcess(process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/c', 'start', '""', `"${url}"`], { verbatim: true });
  return runProcess(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
}

/** What `open` uses to reach the app; the tests replace it, so they never open anything. */
export const openDeps = { launch: launchUrl };
