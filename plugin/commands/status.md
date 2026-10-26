---
description: Show Spine status - who is waiting on Felipe, live agents by project, and this session's inbox
allowed-tools: mcp__plugin_spine_spine__spine_list_agents, mcp__plugin_spine_spine__spine_whoami, mcp__plugin_spine_spine__spine_inbox
---

Show the current Spine status. Call `spine_whoami`, `spine_list_agents` and `spine_inbox` (inbound), then print a compact summary in this order:

1. **Waiting on Felipe**: every agent with status `waiting`, its project, its reason, and how long it has been waiting. Oldest first. Say "nobody" if empty.
2. **Live agents by project**: one line per agent with name, branch, status and current task or last progress. Mark this session as "you" and agents in this project as siblings.
3. **This session's inbox**: open requests (id, what, from, status) and new responses.

End with the dashboard URL. Don't act on any request; this command only reports.
