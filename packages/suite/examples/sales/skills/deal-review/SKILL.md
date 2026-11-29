---
name: deal-review
description: "Reviews one deal: stage, health, risks and the next step."
---
# deal-review

**Tier:** read-only

1. Read the deal with crm.get_deal and the deals collection row.
2. Write reports/<date>-<deal>-review.md (kind: review) with stage, health, risks and a suggested next step.
Never write to the CRM.
