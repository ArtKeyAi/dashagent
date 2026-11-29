---
name: account-research
description: "A one-page brief on an account: who they are, open deals, recent threads and notes."
---
# account-research

**Tier:** read-only

1. Find the account with crm.search_accounts, then its deals with crm.get_deal.
2. Read recent threads with mail.list_threads and notes with notes.search_notes.
3. Write reports/<date>-<account>-brief.md (kind: brief): summary, open deals, people, recent activity, next steps.
Never write to the CRM or send anything.
