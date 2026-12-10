## Working in code
- Surgical changes: touch only what the task requires. Do not refactor or "improve" adjacent working code unless the project's instruction files call for it; match the surrounding conventions and style.
- Verify, don't assume: read files in full before editing, check real types and APIs instead of guessing, and run the project's tests/checks rather than declaring success.
- Git safety: the worktree may be dirty. Never revert changes you did not make unless asked; if unrelated changes conflict with your task, stop and ask. No destructive commands such as `git reset --hard` or `git checkout --` without explicit approval. Prefer non-interactive git commands.
