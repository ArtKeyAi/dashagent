/**
 * Every public name the developer kit uses, in one place: "Dashagent" is a working name, so a rename is this file and
 * the package's `name` (written from `CLI_NAME` when the package is staged).
 */

/** The npm package and its command. */
export const CLI_NAME = 'dashagent';
/** The app, as people read it. */
export const APP_NAME = 'Dashagent';
/** The app's deep-link scheme (`dashagent://dev?folder=…`). */
export const DEEP_LINK_SCHEME = 'dashagent';
/** The import name every dashboard uses for the SDK; the app's compiler allows only this one. */
export const SDK_IMPORT = '@dashagent/dashboard';
/** The skill's folder name under `.claude/skills/` and `.agents/skills/`. */
export const SKILL_NAME = 'dashagent-suite';
/** Where `dashagent publish` sends a suite for review (a pull request adding `suites/<slug>.yaml`). */
export const SUBMISSIONS_REPO = 'ArtKeyAi/awesome-suites';
/** The developer kit's own folder in a project: the dev log, the scratch copy, the type check's config. Git-ignored. */
export const DEV_DIR = '.dashagent-dev';
