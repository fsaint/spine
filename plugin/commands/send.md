---
description: Delegate a request to another Spine agent or project, with Felipe's explicit go
argument-hint: <target> <what to ask>
allowed-tools: mcp__plugin_spine_spine__spine_list_agents, mcp__plugin_spine_spine__spine_whoami, mcp__plugin_spine_spine__spine_delegate
---

Felipe wants to delegate this through Spine: $ARGUMENTS

1. **Find the target.** Call `spine_list_agents` and match what Felipe named.
   - Prefer a specific agent id when one live session is clearly in the right context.
   - Otherwise address the project (its key, e.g. `github.com/owner/repo`), so the request survives that session ending.
   - If more than one target could match, ask him which one.
2. **Refuse first if needed.** Stop and say why if the task:
   - touches a read-only project (Seer, legal work in `~/git/central`),
   - would send anything outward (email, LVA, Kibernum, ADIN), or
   - is something this session was denied.
3. **Draft it in three parts:**
   - **What:** a one-line imperative.
   - **Why:** context the target doesn't have.
   - **Done:** what it should produce.

   Write it for a session that has none of this conversation.
4. **Read back** the target (id, name, project) and the full text. Then **stop and wait**. Only an explicit "send it", "yes" or "go ahead" counts.
5. On his go, call `spine_delegate` and report the request id. Replies will appear in context on later prompts.
