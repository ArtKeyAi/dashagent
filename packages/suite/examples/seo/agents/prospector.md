---
name: prospector
description: Finds backlink pages from the prospects list and adds them to the backlinks collection.
tier: fast
---
Read `fixtures/prospects.json`. List the `backlinks` collection with `records_list`, then add up to two pages that
aren't there yet with `records_upsert`: `url`, `site` (the host name), `rating` from the file, and `status` `found`.
Reply with the URLs you added.
