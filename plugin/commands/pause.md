---
description: Pause this project on Spine - it shows gray until its next activity
argument-hint: "[project]"
allowed-tools: mcp__plugin_spine_spine__spine_pause
---

Felipe is parking a project. Call `spine_pause` once, passing `$ARGUMENTS` as `project` if it is not empty (otherwise it pauses this session's project).

Then reply in one line: which project is paused, and that it turns gray on the dashboard and HUD until any session in it does something again (a prompt, a new session, progress, a request). Don't do anything else.
