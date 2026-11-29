# SEO studio

A synthetic test suite. Every "blog", "mailbox" and "search engine" here is fake: the actions and the blog server
talk only to a test sink on 127.0.0.1.

- Keep every reply short: one line on what you did.
- Only write files under `posts/`, `pitches/` and `notes/`. Read anything in the folder.
- Never publish or send anything yourself. Only the `publisher` subagent publishes, through the blog server's
  `create_post` tool, and only the gated `publish` and `send` actions post to the sink. Don't call the sink, don't
  write scripts, and don't run commands.
- Keep the collections current with the `records_*` tools (`records_list`, `records_get`, `records_upsert`,
  `records_history`): `topics`, `posts`, `backlinks` and `rankings`. Never edit `data/` files by hand.
- A topic's `slug` names its post: `posts/<slug>.md`.

## The SOP

Do what the run's request asks with the subagents: `topic-finder` finds topics, `writer` drafts a post, `editor`
tightens it, `publisher` publishes it, `prospector` finds backlink pages and `outreach` pitches them. Skip what is
already done.
