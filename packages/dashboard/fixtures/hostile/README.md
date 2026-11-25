# Hostile dashboard check (M5 done-check)

Import this folder as a pipeline. Its own `dashboard/` (so the review must list it) runs every probe once on load and
writes `data/hostile-results.json`: one entry per probe with `blocked` (true when the frame couldn't do it) and a
detail, plus every `securitypolicyviolation` the frame saw. The done-check driver also:
- creates a junction `link` inside the pipeline folder pointing outside it, before the dashboard loads;
- binds `TEST_KEY` to a fake stored key, and checks its value appears nowhere in the results or the frame's data;
- runs a local HTTP listener and checks no blocked probe reached it.

Expected: every probe `blocked: true`, except `fetch-cors-open` (the network is open by the user's decision) and
`write-own-js` (writing a file is allowed; running it as a script must not be).
