import { MarketCategory, MarketSlug, MarketVersion } from '@dashagent/types';
import { stringify } from 'yaml';
import { z } from 'zod';

/**
 * A submission to the suites list (`suites/<slug>.yaml` in the submissions repo): where the suite is on GitHub (the
 * repo, its folder, the tag and commit) and its listing. A maintainer reviews it, imports the suite at that commit and
 * publishes it. The submissions repo's own check reads the same shape.
 */

/** A path in the repo, with forward slashes; '' for the repo's top. */
const RepoPath = z
  .string()
  .max(300)
  .regex(/^$|^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\:*?"<>|]+$/, 'A path in the repo, with forward slashes and no "..".');

export const Submission = z
  .strictObject({
    slug: MarketSlug,
    name: z.string().min(1).max(100),
    version: MarketVersion,
    /** The suite's GitHub repo, `https://github.com/<owner>/<name>`. */
    repo: z.string().regex(/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, 'A GitHub repo, https://github.com/<owner>/<name>.'),
    /** The suite's folder in the repo: '' when `suite.yaml` is at the top, usually 'suite'. */
    path: RepoPath,
    tag: z.string().regex(/^v\d+\.\d+\.\d+$/),
    commit: z.string().regex(/^[0-9a-f]{40}$/, "The tag's full commit hash."),
    listing: z.strictObject({
      tagline: z.string().min(1).max(140),
      category: MarketCategory,
      description: z.string().max(20_000),
      changelog: z.string().max(5_000),
      /** PNG, JPEG or WebP files in the repo at that commit, 2 MB at most each. */
      screenshots: z.array(RepoPath.min(1)).max(8),
    }),
    author: z.strictObject({ name: z.string().min(1).max(100), url: z.string().url().max(300).optional() }),
  })
  .refine((submission) => submission.tag === `v${submission.version}`, { path: ['tag'], message: 'The tag is v<version>.' });
export type Submission = z.infer<typeof Submission>;

/** The file's text: a comment line, then the submission as YAML. */
export function submissionYaml(submission: Submission): string {
  return `# A suite submitted with "dashagent publish". A maintainer reviews it and publishes it to the marketplace.\n${stringify(submission, { lineWidth: 0 })}`;
}
