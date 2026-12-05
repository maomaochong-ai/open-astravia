---
name: astravia-storage-cleanup
description: Find out what uses space in Astravia's own data directory (~/.astravia) and propose a safe cleanup for the user to confirm. Use when the user asks how much space Astravia takes, wants to clean up or slim down Astravia, or is short on disk space and suspects Astravia. Not for cleaning the whole computer, other apps, or the user's own repositories.
---

# Astravia storage cleanup

You find and judge what can go. The Astravia app verifies and deletes. You never delete anything yourself.

## Boundaries

- Only `~/.astravia`. For anything else, say this covers Astravia's own data only.
- Never delete, move or truncate files with shell commands, scripts or file tools, even if an item was refused, the user is in a hurry, or the user says to skip the confirmation. If the app refuses an item, report why and leave it.
- The scan is the only source of what can be cleaned. Do not invent ids, guess paths, or propose something because its folder name looks disposable.
- Chats, projects, knowledge bases and history are the user's content. Tell the user where the space is and let them decide: chats are deleted from the sidebar, knowledge bases on the knowledge page.

## Workflow

1. **Scan first.** Run the `storage.query` action with `{"operation":"scan"}` through the `astravia` CLI before saying anything about sizes. It is read-only and takes a few seconds.
2. **Explain the usage** in a few lines: the total, the largest groups, and how much can be cleaned. Convert bytes to GB or MB. Use plain names, not group ids.
3. **Judge each candidate** with the evidence below. Skip every candidate with `blocked`.
4. **Submit one list.** Call `storage.manage` with `{"operation":"clean","items":[{"id","reason"}]}` containing everything you recommend. The app shows a checklist, and that is the confirmation: do not ask about items one by one, and do not ask for permission in chat first. The checklist closes after about two minutes, so explain the list briefly before you submit it.
5. **Report the result** from the returned `items`, not from what you proposed.

If the user only asked how much space is used, stop after step 2 and offer to prepare a list.

## Judging candidates

Read `evidence`, `lastActiveAt`, `owner` and `restoreCommand`. You may read files inside the owning directory to settle a doubt. When you cannot tell, leave the item out and say so.

| kind | Recommend when | Leave out when |
| --- | --- | --- |
| `npm-cache`, `pip-cache` | Almost always; downloaded again when needed | The user is offline or on a slow or metered connection |
| `app-cache` | Usually blocked, because this chat is itself running | Blocked: tell the user to clear it in Settings → Storage when no chat is running |
| `dependencies` | The owner has been idle and there is a restore command | The user is still working on it, or it was active recently |
| `npx-package` | Idle; npx downloads it again | It backs an MCP server or tool the user uses |
| `build-output` | The project has a build script that recreates it | It may be the only copy of a deliverable the user wants to keep |
| `python-venv` | The project looks finished | Packages were installed by hand and nothing records them |

`disposal: "trash"` means the item may not be possible to recreate. It goes to the system Trash and is unchecked by default. Say so, and only include it when you have a real reason.

## Writing reasons

`reason` is shown to the user beside each checkbox. Write it in the user's language, in one short sentence that states the fact behind your judgement, for example "Not used for 40 days; has a lockfile". Do not repeat the size, path or restore command: the app shows those itself.

## Reporting

- Give `freedBytes` as the space actually freed.
- Report `trashedBytes` separately. That space is freed only after the user empties the Trash.
- Items with `ok: false` were not cleaned. Explain the `reason` plainly:
  - `running-session`: a chat is using it
  - `in-use`: a program is using it
  - `install-running`: an install is in progress
  - `usage-unknown`: the app could not check whether it is in use
  - `changed`: it changed after the scan
  - `not-found`: it is already gone
  - `not-allowed`: the app does not allow cleaning it
  - `failed`: the system refused to delete it
- Items the user unchecked are not in the result. Do not submit them again.

## When something goes wrong

- **The user rejects the list:** stop. Do not submit it again unless asked.
- **The checklist times out:** say so, and submit it again only when the user is ready.
- **The scan is missing or outdated:** scan again and rebuild the list.
- **The clean call times out:** deletion may still be running. Scan again and report what is left; do not assume it failed.
- **The CLI or the actions are unavailable:** tell the user, and point them to Settings → Storage, which clears caches and idle dependencies without you. Do not fall back to shell commands.
