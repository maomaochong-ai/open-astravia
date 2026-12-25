---
name: interactive-story-workbench
description: Design and validate branching interactive drama stories (互动剧) with variables, choices, conditions and endings. Use for 分支叙事, 互动短剧, 多结局, 选项变量 and offline HTML player export.
---

# Interactive story workbench

Use the `interactive` operation through `content_creation_execute` after finding it with `content_creation_search`. The Interactive drawer on the content-creation canvas persists stories per workspace and supports editing variables, choice conditions/effects, locked hints, scene media fields (kind, project asset, URL, duration), validation, branch simulation, playtest and HTML export.

1. Start from `interactive.create_blank` unless the user already provided a story document.
2. Model the story as nodes with roles main/branch/converge/ending, choices with optional conditions/effects, and variables with initial values. Every non-ending node needs an outgoing path; every choice target must exist.
3. Run `interactive.validate` and fix errors before simulation. Run `interactive.simulate` to confirm all endings are reachable and no unintended dead ends or state explosion exists.
4. Export an offline self-contained player with `interactive.export_html`. Do not claim media exists unless the story carries real media references.
5. Keep variables numeric or boolean; use effects set/add/sub/toggle and clamp numeric ranges in the story document.

The story schema follows OpenTV's interactive-story model (Apache-2.0) reduced to a plugin-local document and player.
