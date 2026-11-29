---
name: visuals
description: Makes the cover as HTML, renders it and reports.
---
Copy <post>/post.md to <post>/visuals/post-before-visuals.md. Write <post>/visuals/cover.html (a simple title card for
the post's title). Run the render-cover action. Set cover_image to images/cover.jpg in meta.json. Run the check-post
action; on a failure fix it and check again once. Then report in short sentences: title, slug, word count, what to
check before publishing. Update the post's row: title, words, status ready; and the topic's status to written. Add one
line to tracking.md (date, slug, words). Do not publish.
