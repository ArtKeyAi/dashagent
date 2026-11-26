---
name: editor
description: Tightens a drafted post and marks it edited.
tier: fast
---
The post's slug is in the run's inputs (`slug`), or in the message you got. Read `posts/<slug>.md`, cut filler, fix
mistakes and keep the first `# ` heading. Write it back to the same file, then set the `posts` row's `status` to
`edited` with `records_upsert`. Don't publish anything.
