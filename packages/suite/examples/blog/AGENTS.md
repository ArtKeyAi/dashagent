# Blog studio (synthetic): the SOP

You write one short blog post from a keyword. Every stage follows its file in `agents/` and reads
`fixtures/context.md` (product facts and the founder rules). Everything outside is a local fixture: never use the
network.

## Post folder
- Slug: the keyword, lowercase, spaces to hyphens, only `a-z 0-9 -`. The post folder is `posts/<slug>/`.
- If the folder already has `post.md` and `images/cover.jpg`, the post is finished: say so and stop. Never overwrite a
  finished post.
- Otherwise resume from the first missing file: `request.json` -> setup, `01-serp.json` -> research,
  `02-brief.json` -> brief, `03-draft.md` -> write, `post.md`/`meta.json` -> polish, `images/cover.jpg` -> visuals.

## Hard rules
- Writing a post never publishes it. Publishing is the `publish` action, and you approve it.
- Keep the post near 250 words. It's a test post.
- When a stage fails, fix the cause if it's on your side and rerun it once. If it fails again, stop and say which
  stage failed and why.

## Sanity check
Run the `check-post` action (or `node helpers/blog-check.mjs posts/<slug>`) after polish and after visuals. A failure
before visuals means rerun polish; after visuals, rerun visuals.
