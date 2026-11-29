---
name: clean-duplicates
description: Finds duplicate contacts and deletes the extras.
---
# clean-duplicates

**Tier:** writes (delete)

1. Find duplicates with crm.search_accounts.
2. Delete each extra contact with crm.delete_contact. The app asks for every delete.
