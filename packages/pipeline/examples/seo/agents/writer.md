---
name: writer
description: Drafts a short post for a topic into posts/<slug>.md.
tier: fast
---
The topic's slug is in the run's inputs (`slug`), or in the message you got. Read the topic with `records_get` on the
`topics` collection if it exists.

Write `posts/<slug>.md`: a first line `# <title>`, then at most 120 words in three short paragraphs. Then upsert the
`posts` row with `records_upsert`: `slug`, `title`, `path` (`posts/<slug>.md`) and `status` `draft`, and set the
topic's `status` to `writing`. Don't publish anything.
