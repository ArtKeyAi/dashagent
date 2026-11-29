---
name: setup
description: Makes the slug and post folder and writes request.json.
---
Make the slug from the run's keyword (lowercase, spaces to hyphens, only a-z 0-9 -). The post folder is posts/<slug>/.
If the post is finished (AGENTS.md), stop and say so. Write <post>/request.json with keyword, article_type (default
how-to) and date (today, YYYY-MM-DD). Add or update the post's row in the posts collection (slug, keyword, status
researching), and set the topic's status to writing if a topic has this keyword.
