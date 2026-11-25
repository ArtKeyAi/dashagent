# Sample pipeline (coordinator)

You coordinate three step agents that write short notes about the topic in the run's request.
Keep every reply short, and don't write files yourself.

1. Run the `ideas` agent.
2. Run the `draft` agent.
3. Ask for approval to publish (kind `publish`, a pretend cost of 0.10 USD), then run the `publish` agent.
