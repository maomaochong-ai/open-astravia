<p align="center">
  <img src="docs/assets/banner-en.webp" alt="Astravia — an open-source desktop AI agent for real work">
</p>

<h1 align="center">Astravia</h1>

<p align="center">
  An open-source desktop AI agent for real work — local-first, extensible, and under your control.
</p>

<p align="center">
  <a href="https://www.astravia.dev"><img src="https://img.shields.io/badge/website-astravia.dev-0b7285" alt="Website"></a>
  <a href="https://docs.astravia.dev"><img src="https://img.shields.io/badge/docs-docs.astravia.dev-f06449" alt="Documentation"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 license"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey" alt="macOS, Windows, and Linux">
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <b>English</b> ·
  <a href="https://www.astravia.dev/#download">Download</a> ·
  <a href="https://docs.astravia.dev/getting-started/">Get started</a> ·
  <a href="https://github.com/maomaochong-ai/open-astravia/discussions">Discussions</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

Astravia brings models, project files, local tools, and reusable capabilities into one desktop workspace. Use it for coding, documents, data, research, creative work, and repeatable workflows without giving up control of the environment where the work happens.

It is more than a chat interface: Astravia can inspect a workspace, use tools with visible permission boundaries, produce real files, and keep the execution trail available for review.

<p align="center">
  <img src="docs/assets/screenshot-newyear.webp" alt="Astravia New Year themed workspace">
</p>

## Why Astravia

| | What it means |
|---|---|
| **Local-first workspace** | Projects, sessions, files, and execution live in the environment you choose. |
| **Bring your own models** | Connect supported providers, OpenAI-compatible endpoints, or local inference through BYOK. |
| **Real tools and artifacts** | Work with code, documents, spreadsheets, media, commands, and generated files in one task flow. |
| **Reviewable execution** | Tool calls, plans, permissions, progress, results, and recovery paths remain visible. |
| **Reusable workflows** | Extend the agent with skills, MCP servers, plugins, themes, knowledge, batch tasks, and automation. |
| **Open client stack** | The desktop app, CLI, SDK, plugin system, themes, mobile client, and IM gateway are developed in this repository. |

## Start here

| I want to… | Start with |
|---|---|
| Use the desktop app | [Download for macOS, Windows, or Linux](https://www.astravia.dev/#download), then follow [installation and first setup](https://docs.astravia.dev/getting-started/installation-and-updates/). |
| Complete a real task | Follow the [first-task walkthrough](https://docs.astravia.dev/getting-started/first-task/). |
| Understand the product | Read the [product guide](https://docs.astravia.dev/product/overview/) and [security and data boundaries](https://docs.astravia.dev/reference/security-and-data/). |
| Put work on a schedule | Start with [batch tasks](https://docs.astravia.dev/product/batch-tasks/) and [automation](https://docs.astravia.dev/product/automation/). |
| Build an extension | Choose between [skills, MCP, plugins, themes, SDK, RPC, and CLI](https://docs.astravia.dev/developers/overview/). |
| Contribute code | Read [`QUICKSTART.md`](QUICKSTART.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md). |

### Run from source

Requires **Bun 1.3+** and **Node.js 20+**.

```bash
git clone https://github.com/maomaochong-ai/open-astravia.git
cd open-astravia
git switch dev
bun install
cd apps/desktop
bun run dev
```

The development app uses `~/.astravia-dev` by default, keeping installed-app data in `~/.astravia` untouched. Root-level `bun run dev` watches core libraries; it does not launch Electron. See [`QUICKSTART.md`](QUICKSTART.md) for the complete setup and validation commands.

## What you can do

- **Work in projects and sessions.** Keep task history, files, context, artifacts, and execution details together, and return to where you left off.
- **Use local and external tools.** Run commands, inspect files, connect MCP services, drive a real browser, and approve sensitive operations explicitly.
- **Handle professional artifacts.** Preview and work with source code, PDF, Office files, spreadsheets, images, audio, video, SVG, and generated UI on the design canvas.
- **Scale a proven task.** Run the same workflow across directories with [batch tasks](https://docs.astravia.dev/product/batch-tasks/), schedule it as [automation](https://docs.astravia.dev/product/automation/), or split the work with [expert teams](https://docs.astravia.dev/product/agent-teams/).
- **Reuse organizational knowledge.** Build local [knowledge bases](https://docs.astravia.dev/product/knowledge-base/) and install skills, MCP servers, plugins, and bundles from [Capabilities](https://docs.astravia.dev/product/abilities/).
- **Keep working away from the desk.** Reach your sessions through the IM gateway or follow them from your [phone](https://docs.astravia.dev/product/remote-control/).

The public documentation has the current task guides and screenshots: [browse all product capabilities](https://docs.astravia.dev/product/overview/).

## Git and code review

Review what the agent changed, write the commit message, and commit without leaving the session.

<p align="center">
  <img src="docs/assets/git-graph.webp" alt="Git panel in Astravia with the conversation on the left, a release-version timeline of commits in the middle, and the selected commit's changed files on the right">
</p>

- **AI commit messages.** Click ✨ in the commit box and Astravia writes the message from your diff. It follows the rules in the project's `AGENTS.md` / `CLAUDE.md` first, then your own template, and matches the style of recent commits. Stop it at any time or edit the result, and pick the model it uses in settings. It never adds a session to your sidebar.
- **Review each turn.** See only the files changed in the last turn. Revert or restore them one by one, comment on specific lines, and send all your comments back to the agent at once.
- **Everyday Git in one panel.** Stage, discard, resolve conflicts, commit, amend, pull, and push. Switch branches and commit from the session's top bar too.
- **Commit graph.** Browse local and remote branches, and open any commit to see its files and diffs. Right-click to create a branch, check out, or reset; checkout and reset ask for confirmation first.

Staging only part of a file is not supported yet; use the built-in terminal for that.

### GitHub Workbench

The GitHub Workbench plugin lets you handle issues and pull requests without leaving Astravia. It is not preinstalled: open **Capabilities** in the sidebar, search for **GitHub Workbench**, and add it.

<p align="center">
  <img src="docs/assets/github-workbench.webp" width="49%" alt="GitHub Workbench page in Astravia with a queue of pull requests and issues that need you on the left and an open issue on the right">
  <img src="docs/assets/github-repository.webp" width="49%" alt="GitHub tab in an Astravia project showing the repository summary, stars and forks, the current branch, and open issues">
</p>

- **See what needs you.** Review requests, your own pull requests with failing CI or requested changes, mentions, and assignments, all in one list.
- **Hand it to the AI.** Triage an issue, draft a reply, review a pull request, or fix CI in a new session inside your local clone. The AI is told to draft first and wait for your confirmation before it posts, merges, or pushes.
- **Keep the repository beside your code.** The GitHub tab shows repository stats, the current branch's pull request and checks, and every issue. It can also draft a pull request with AI.
- **Confirm before anything changes.** Commenting, approving, merging, labeling, and closing from the workbench show the exact command first.

It needs Astravia 0.6.32 or later and the [GitHub CLI](https://cli.github.com/), signed in with `gh auth login`.

## Remote development

Open a folder on an SSH host as a project. The agent's commands, file edits, and searches run on that machine, while model keys and session history stay on your computer.

<p align="center">
  <img src="docs/assets/remote-development.webp" alt="Add SSH host dialog in Astravia with fields for host address, port, username, private key file, and display name">
</p>

- **Uses your existing SSH setup.** If `ssh host` works in your terminal, Astravia can connect. Import aliases from `~/.ssh/config`; jump hosts keep working.
- **Map remote ports to your computer.** The port mapping panel lists services running on the host with their process, command line, and start time. Map one with a click and preview it in the built-in browser, or stop the process holding a port.
- **A terminal on the host.** The session terminal opens in the remote project folder, and the Git panel works on the remote repository.
- **Background tasks keep running.** Dev servers the agent starts survive a dropped connection when Astravia's small helper can run on the host.

Remote hosts need Linux or macOS; you can connect from macOS, Windows, or Linux. Remote projects have no sandbox, so commands run with the permissions of your login account. See [platform support](https://docs.astravia.dev/reference/compatibility/).

## Design canvas

The design canvas is built into the desktop app. Describe the screens you need, and Astravia lays them out side by side. Every frame is a real React page rather than a picture.

<p align="center">
  <img src="docs/assets/design-gallery.webp" width="49%" alt="Design gallery in Astravia with ready-made styles">
  <img src="docs/assets/design-canvas.webp" width="49%" alt="Design canvas in Astravia with the conversation on the left and a selected landing page frame on the right">
</p>

- **Design more than app screens.** Make mobile, watch, and desktop interfaces, landing pages, slides, and posters, and mix sizes in one design.
- **Point at what to change.** Select a frame or a single element and say what you want, or pin notes on the canvas for Astravia to work through.
- **Click through it.** Switch to interaction mode to follow real links between screens at preset device sizes.
- **Go back to any version.** Astravia saves a version after each change it completes, and restoring one keeps your current state too.
- **Take it with you.** Export images, PDF, or mockups, or send an `.astd` share file. The design itself is a folder of source files that can live in Git.

Open **Design** in the sidebar to start from a blank design or a ready-made style. See the [design canvas guide](https://docs.astravia.dev/product/design/).

### Designs for every device

The design canvas also covers multi-device work, with frames sized for each screen.

**Watch**

<p align="center">
  <img src="docs/assets/design-watch-sleep.webp" width="49%" alt="Sleep summary screen on a watch, made with the design canvas">
  <img src="docs/assets/design-watch-recorder.webp" width="49%" alt="Meeting recorder screen on a watch, made with the design canvas">
</p>

**iPad & iPhone**

<p align="center">
  <img src="docs/assets/design-ipad-meeting.webp" width="74.23%" alt="Learning dashboard on an iPad in Astravia's design canvas interaction mode"><img src="docs/assets/design-iphone-community.webp" width="25.77%" alt="Learning app home screen on an iPhone, made with the design canvas">
</p>

### Logos

The design canvas works for logos and app icons as well.

<p align="center">
  <img src="docs/assets/design-logo-play.webp" width="49%" alt="App icon with a white play symbol on a blue gradient shape, made with the design canvas">
  <img src="docs/assets/design-logo-hexagon.webp" width="49%" alt="App icon with a white letter G made of folded strips on a blue hexagon, made with the design canvas">
</p>

## Automation and batch tasks

Once a task works in a normal session, put it on a schedule or run it across many folders.


**Automation: one task, on a schedule**

- **Pick when it runs.** Once, every few minutes, hourly, daily, weekly, monthly, or with a cron expression.
- **Start fresh or keep the context.** Each run can open a new session or continue in the same one.
- **Get the result where you chat.** Send it to an IM conversation or a group bot webhook.
- **Check what happened.** The run history shows successes, failures, and skipped or missed runs, and opens the session behind each run.

**Batch tasks: one prompt, many folders**

- **Every folder gets its own session.** Set the prompt, model, and timeout once, and choose how many run at the same time.
- **Check for real files.** List the files each folder must end up with; a task only counts as done when they exist.
- **Rerun only the failures.** Reset the failed folders without touching the finished ones.

Automations run on your computer, so Astravia must be open and the computer awake. Missed runs are recorded but not made up later. See the [automation](https://docs.astravia.dev/product/automation/) and [batch task](https://docs.astravia.dev/product/batch-tasks/) guides.

## Swarm

Hand one goal to a swarm: a queen splits it into tasks, worker bees finish them in parallel inside isolated working copies, and the queen lands a file-level three-way merge. You only talk to the queen; it owns both the split and the merge.

<p align="center">
  <img src="docs/assets/swarm-overview.webp" width="49%" alt="A swarm overview, with a queen splitting one goal across worker bees working in parallel">
  <img src="docs/assets/swarm-report.webp" width="49%" alt="A structured research report produced by a swarm">
</p>

- **The queen splits, the workers run in parallel.** One goal, one delivery. The queen breaks the goal into independent tasks; each worker takes one and works in its own isolated working copy, never seeing the others' intermediate changes.
- **A message board for coordination.** Workers post the conclusions they need to share publicly on the board, visible to the whole swarm.
- **File-level three-way merge.** The queen merges against the initial snapshot: a file changed by only one side takes that version, and a file changed differently by several sides is listed as a conflict for the queen to resolve.
- **Changes stay until you land them.** End the swarm by landing everything at once, reviewing each change, or discarding them all. A snapshot is kept before discarding, so changes can be restored from the landing log.

## Plugins

Plugins add new pages, panels, and agent tools to Astravia. Find them under **Capabilities** in the sidebar, next to skills, MCP connectors, and bundles.

<p align="center">
  <img src="docs/assets/abilities.webp" width="49%" alt="Capabilities page in Astravia listing plugins, skills, and connectors to add">
  <img src="docs/assets/plugin-detail.webp" width="49%" alt="Detail page of the novel studio plugin with buttons to disable, reload, review permissions, and remove it">
</p>

- **Change more than the chat.** A plugin can add a full page, an activity or bottom panel, file previews, message cards, and top bar buttons.
- **Give the agent new abilities.** Plugins can register tools and hooks, and bundle skills, MCP servers, agents, and teams. They can also connect model, image, video, and OCR services.
- **You approve the permissions.** Each plugin declares what it needs. You grant permissions when you enable it and can review them later.
- **Use your own sources.** Add a GitHub repository as an ability source, including private ones, or import an `.astraviapkg` file.

Git, the design canvas, and the built-in browser are plugins too. Preinstalled plugins also include charts, Office/media/SVG previews, the plugin workbench, content creation, and action recording; they use the same extension points as third-party plugins.

## Extension model

Astravia exposes several extension levels so a simple workflow does not need to become a full plugin:

| Extension | Use it for | Guide |
|---|---|---|
| **Skill** | Teach the agent a repeatable method or domain workflow. | [Abilities](https://docs.astravia.dev/product/abilities/) |
| **MCP** | Connect external tools and data over a standard protocol. | [MCP connectors](https://docs.astravia.dev/product/mcp/) |
| **Plugin** | Extend the desktop UI, files, messages, tools, and host actions. | [Plugin development](https://docs.astravia.dev/plugins/overview/) |
| **Theme** | Replace the visual system and provide theme-specific pages. | [Theme development](https://docs.astravia.dev/themes/overview/) |
| **SDK / RPC / CLI** | Embed or drive the agent from another application or process. | [Developer paths](https://docs.astravia.dev/developers/overview/) |

### Build a plugin from any directory

You do not need this repository, or an Astravia source checkout, to build a plugin. Nor does an agent:

```bash
npx @astravia-org/plugin-cli init --id my-plugin --name "My Plugin"
cd my-plugin && npm install
npx astravia-plugin-cli docs      # where the manual is, and which SDK version it documents
npm run install:astravia          # build, package, install into the running desktop app
npx astravia-plugin-cli watch     # hot reload: the host loads the plugin from this directory
```

`init` also writes an `AGENTS.md`, so **any** coding agent — Claude Code, Cursor, or Astravia's own — picks the project up without host-side setup. The plugin manual ships inside `@astravia-org/plugin-sdk`, so the contract an agent reads is the contract the project compiles against; `docs` locates it rather than anyone hard-coding a `node_modules` path.

To publish several abilities from one repository, scaffold a marketplace:

```bash
npx @astravia-org/plugin-cli init hub --name my-market \
  --repository https://github.com/me/my-market --min-app-version 0.55.0
```

That lays down the index, the `abilities/` layout, a repository-level `AGENTS.md`, and CI running `astravia-plugin-cli sync --check`, which keeps `.astravia/marketplace.json` reconciled with each ability package. Development commands always act on the nearest ability directory, so working inside a marketplace is identical to working on a standalone plugin.

Plugins declare capabilities in `plugin.json`; privileged operations are authorized by the host and checked again at runtime. Plugins run inside the desktop renderer and should be treated as curated code, not as an arbitrary-code sandbox. Read the [plugin trust and permission model](https://docs.astravia.dev/plugins/manifest-and-permissions/) before distributing one.

## Data and build modes

A source checkout produces the **serv-less** build by default. It has no dependency on an Astravia-operated backend: no account, subscription, remote administration, or hosted marketplace is required. Model requests go to the endpoint you configure, and credentials remain in local credential storage.

Official installers may enable the optional Astravia Serv integration for accounts, subscriptions, and a hosted marketplace. That integration is selected at build time; it is not silently enabled in a serv-less build.

Local-first does not mean zero network traffic. Model providers, MCP servers, plugins, webhooks, IM integrations, and update sources can each create their own data boundary. Review:

- [Security and data boundaries](https://docs.astravia.dev/reference/security-and-data/)
- [Configuration paths](https://docs.astravia.dev/reference/configuration-paths/)
- [Build modes and environment variables](docs/desktop/build-modes.en.md)
- [Security policy](SECURITY.md)

## Repository map

This is a Bun/TypeScript monorepo with additional Swift, Kotlin and Go applications. Dependencies point from applications toward reusable packages; `packages/*` never depend on `apps/*`.

| Area | Responsibility |
|---|---|
| [`apps/desktop`](apps/desktop) | Electron desktop host and renderer |
| [`apps/cli-host`](apps/cli-host) | CLI host for the coding agent |
| [`apps/docs-site`](apps/docs-site) | Next.js documentation site published at `docs.astravia.dev` |
| [`apps/mobile/client-apple`](apps/mobile/client-apple) | Native iOS client in Swift/SwiftUI (pairs with the desktop over LAN or relay, end-to-end encrypted) |
| [`apps/mobile/client-android`](apps/mobile/client-android) | Kotlin Multiplatform Android client (remote protocol v2; view and drive the desktop) |
| [`apps/im-gateway`](apps/im-gateway) | Go IM sidecar gateway |
| [`apps/remote-relay`](apps/remote-relay) | Cloudflare Worker / Durable Object relay that only forwards ciphertext |
| [`apps/ssh-helper`](apps/ssh-helper) | Remote helper for SSH projects (single static Go binary over SSH stdio) |
| [`apps/ssh-askpass`](apps/ssh-askpass) | SSH askpass helper for Windows (static Go build) |
| [`packages/ai`](packages/ai) · [`packages/agent`](packages/agent) | Provider abstraction and the agent loop |
| [`packages/coding-agent`](packages/coding-agent) · `packages/runtime-*` | Product composition, runtime contracts, tools, storage, MCP, and host adapters |
| [`packages/plugins`](packages/plugins) · [`packages/themes`](packages/themes) | Extension SDKs, presets, and themes |

Architecture details and public integration contracts live in the [developer documentation](https://docs.astravia.dev/developers/architecture/) and [`docs/adr/`](docs/adr/).

## Develop and contribute

Use Bun and the repository scripts; do not run bare `bun test` in this monorepo.

```bash
bun run check:quick              # changed-file lint and architecture guards
bun run check                    # full lint, types, and architecture guards
bun run test:pkg <package-name>  # focused package tests
bun run test:changed             # tests affected by the current diff
```

Pull requests target the **`dev`** branch. The contribution map, test expectations, and review bar are in [`CONTRIBUTING.md`](CONTRIBUTING.md). Architecture and Agent collaboration rules are in [`AGENTS.md`](AGENTS.md).

Questions and early ideas belong in [GitHub Discussions](https://github.com/maomaochong-ai/open-astravia/discussions). Report vulnerabilities privately through [GitHub Security Advisories](https://github.com/maomaochong-ai/open-astravia/security/advisories/new).

## Documentation

- [User and product guides](https://docs.astravia.dev/product/overview/)
- [Plugin development](https://docs.astravia.dev/plugins/overview/)
- [Theme development](https://docs.astravia.dev/themes/overview/)
- [SDK, RPC, CLI, and architecture](https://docs.astravia.dev/developers/overview/)
- [Troubleshooting](https://docs.astravia.dev/troubleshooting/)
- [`QUICKSTART.md`](QUICKSTART.md) for repository setup
- [`CONTRIBUTING.md`](CONTRIBUTING.md) for contributions
- [`docs/adr/`](docs/adr/) for architecture decisions

The documentation site also publishes [`llms.txt`](https://docs.astravia.dev/llms.txt), [`llms-full.txt`](https://docs.astravia.dev/llms-full.txt), and a Markdown representation of each page for Agent consumption.

## Community

Scan the codes to join, share usage notes, report problems, and follow releases.

<p align="center">
  <table width="100%" style="border-collapse:separate;border-spacing:16px 0;">
    <tr>
      <td align="center" style="border:1px solid #d0d7de;border-radius:12px;padding:20px 16px;background:#f6f8fa;vertical-align:top;">
        <div style="display:inline-block;padding:3px 10px;border-radius:20px;background:#12b7f5;color:#fff;font-size:12px;font-weight:600;margin-bottom:12px;">QQ</div><br />
        <img src="docs/assets/community/qq-group.png" width="200" alt="QQ group" style="border-radius:6px;" /><br />
        <p style="margin:12px 0 0 0;font-weight:600;font-size:15px;">QQ group</p>
        <p style="margin:4px 0 0 0;color:#656d76;font-size:13px;">Daily chat · problem reports</p>
      </td>
      <td align="center" style="border:1px solid #d0d7de;border-radius:12px;padding:20px 16px;background:#f6f8fa;vertical-align:top;">
        <div style="display:inline-block;padding:3px 10px;border-radius:20px;background:#07c160;color:#fff;font-size:12px;font-weight:600;margin-bottom:12px;">WeChat</div><br />
        <img src="docs/assets/community/wechat-group.png" width="200" alt="WeChat group" style="border-radius:6px;" /><br />
        <p style="margin:12px 0 0 0;font-weight:600;font-size:15px;">WeChat group</p>
        <p style="margin:4px 0 0 0;color:#656d76;font-size:13px;">Release news · beta recruiting</p>
      </td>
    </tr>
  </table>
</p>

Longer, searchable threads still belong in [GitHub Discussions](https://github.com/maomaochong-ai/open-astravia/discussions), and vulnerabilities go through [GitHub Security Advisories](https://github.com/maomaochong-ai/open-astravia/security/advisories/new) — please do not report them in the chat groups.

## Credits and license

**Special thanks to [Open Vetta](https://github.com/openvetta/open-vetta).** Astravia is a derivative work of that project: the desktop application, agent-team runtime, plugin SDK, theme system, and preset plugins originate from it, and have been rebranded, localized, and substantially extended here. Astravia would not exist without the foundation Open Vetta laid; its copyright and Apache-2.0 license terms are retained, with full attribution in [`NOTICE`](NOTICE).

Astravia also builds on work from the wider open-source ecosystem, including pi, Codex CLI, MCP, Electron, React, Bun, models.dev, and the projects listed in [`NOTICE`](NOTICE). The complete third-party inventory and original notices live there.

Licensed under [Apache-2.0](LICENSE).

- **Friends & Links:** [LINUX DO](https://linux.do/) — a Chinese community for technology enthusiasts.

## Contributors

Thanks to everyone who has contributed to Astravia. Want to join them? Start with [`CONTRIBUTING.md`](CONTRIBUTING.md).

<a href="https://github.com/maomaochong-ai/open-astravia/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=maomaochong-ai/open-astravia" alt="Astravia contributors">
</a>

## Star History

<a href="https://www.star-history.com/?repos=maomaochong-ai%2Fopen-astravia&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=maomaochong-ai/open-astravia&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=maomaochong-ai/open-astravia&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=maomaochong-ai/open-astravia&type=date&legend=top-left" />
 </picture>
</a>
