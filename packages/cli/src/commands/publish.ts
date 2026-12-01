import type { Command } from '../command';
import { SUBMISSIONS_REPO } from '../names';
import { EXIT } from '../output';
import { publish } from '../publish';
import { publishDeps } from '../publish/runner';

export const publishCommand: Command = {
  name: 'publish',
  summary: `Send the suite for review: a pull request to ${SUBMISSIONS_REPO} that adds suites/<slug>.yaml.`,
  usage: 'dashagent publish [folder] --tagline <text> --category <name> [--description <text>] [--changelog <text>] [--screenshot <path>]... [--repo <owner/name>] [--yes]',
  details:
    "The suite must be in a GitHub repo with its version tagged (v<version>) and pushed. Validates and packs it, then prepares the submission: the repo, the suite's path in it, the tag and commit, the version and the listing. Without --yes it changes nothing and prints what it would do. With --yes and the GitHub CLI signed in, it forks the submissions repo and opens the pull request on the author's account; without gh it prints the file and the link to open it by hand. A maintainer reviews it and publishes it to the marketplace. Coding agents: never pass --yes; the author does.",
  flags: {
    tagline: { type: 'string', value: '<text>', description: 'One line for the listing.' },
    category: { type: 'string', value: '<name>', description: 'The marketplace category, such as marketing or sales.' },
    description: { type: 'string', value: '<text>', description: "The listing's longer text (Markdown). Default: suite.yaml's description." },
    changelog: { type: 'string', value: '<text>', description: "What's new in this version." },
    screenshot: { type: 'string', multiple: true, value: '<path>', description: 'A PNG, JPEG or WebP in the repo, 2 MB at most; repeat for more.' },
    repo: { type: 'string', value: '<owner/name>', description: `Where to send it. Default: ${SUBMISSIONS_REPO}.` },
    yes: { type: 'boolean', description: 'Open the pull request. Without it nothing changes.' },
  },
  output: {
    submission: 'The suites/<slug>.yaml content.',
    slug: "The suite's marketplace slug.",
    pullRequest: "The pull request's URL once opened, else null.",
    steps: 'What it did, or would do, in order.',
    problems: "What isn't ready, as in validate (the repo, the tag and the listing included).",
  },
  exits: {
    [EXIT.ok]: 'The pull request is open.',
    [EXIT.problems]: "Validate found errors, or the repo, tag or listing isn't ready.",
    [EXIT.waiting]: 'Prepared only: the author runs it again with --yes, or opens the printed link.',
  },
  run: (input) => publish(input, publishDeps.runner),
};
