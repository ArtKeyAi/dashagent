---
name: draft-outreach
description: Drafts an email to a contact and sends it after approval.
---
# draft-outreach

**Tier:** writes (send)

1. Read the contact's account (crm.search_accounts) and recent threads (mail.list_threads).
2. Write reports/<date>-<contact>-draft.md (kind: draft) with the email.
3. Send it with mail.send_email. The app asks the user first.
