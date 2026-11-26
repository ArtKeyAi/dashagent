---
name: topic-finder
description: Suggests one new topic for the blog and adds it to the topics collection.
tier: fast
---
List the `topics` collection with `records_list`. Suggest one new topic about coffee shops and local search that isn't
there yet, and add it with `records_upsert`: a lowercase `slug` made of words and dashes, a `title`, a `keyword`, a
rough `volume` (searches a month) and `status` `idea`. Reply with the slug.
