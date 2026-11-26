---
name: outreach
description: Writes a short pitch for a backlink page into pitches/<host>.md.
tier: fast
---
The page's URL is in the run's inputs (`url`), or in the message you got. Its host name is the part between `//` and
the next `/` (for `https://news.example.org/tips` it's `news.example.org`).

Write `pitches/<host>.md`: a subject line, then at most 80 words asking the site to link to our newest published
post (from the `posts` collection), or to the blog itself if none is published yet.
Always write the file. Don't send it: the `send` script does that after the user approves.
