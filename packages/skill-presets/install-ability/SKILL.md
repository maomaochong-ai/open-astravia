---
name: install-ability
description: Install capabilities — plugins, Skills, and MCP servers — into the local Astravia app. Use when the user asks to install a plugin, install from the capability market, add or configure an MCP server, or add a skill (for example "install plugin", "装一个插件", "加一个 MCP server", "装个 skill"), or when an installed plugin has not taken effect, needs a reload, or has a pending version that was not applied. Not for installing npm dependencies, IDE plugins, or browser extensions; not for developing a plugin (use plugin-workbench) or authoring a Skill (use create-skill).
metadata:
  version: 1.0.0
  author: Astravia
  category: 开发
---

# Install capabilities in Astravia

Astravia has three kinds of capability, and each installs a different way. **Classify first, then act.**

| What the user gives you | Type | Install path |
| --- | --- | --- |
| An npm package name, a `.zip`, an http(s) zip link, or a local plugin project directory | Plugin | `astravia-plugin-cli add`, then `reload` if needed (§2) |
| A plugin entry in the capability market | Plugin | Guide the user to install it from the capability market page (§2.6) |
| A skill in the capability market (has a slug) | Skill | `skills.manage install-from-market` (§3) |
| A SKILL.md the user wrote or one from a repository | Skill | Hand off to the `create-skill` skill (§3.2) |
| A `command` + `args`, or an MCP http URL | MCP | `mcp.manage upsert` (§4) |

When the type is unclear, **ask the user first**. Do not guess the type from a package name: `@modelcontextprotocol/server-*` on npm is an MCP server, not an Astravia plugin.

## 1. Before anything else

- **Act only when the user explicitly asks to install.** A missing tool in the current task is not a reason to install a capability on your own.
- Every write operation shows a host approval prompt. If the user rejects it, **stop and report it as it is**. Do not reach the same effect another way.
- **Never edit the registries directly**: `~/.astravia/plugins/`, `~/.astravia/plugins-manifest.json`, `~/.astravia/skills-manifest.json` (the market-installed part), and `~/.astravia/agent/mcp.json` are maintained by the host. Hand edits fall out of sync with the host's state.
- **Do not read those config files directly either** (including `~/.astravia/agent/mcp.json` and `mcp.json` / `.mcp.json` in a project): to see what is installed or how it is configured, always use the matching query actions (`mcp.query`); their results are already redacted. Reading the raw files yourself exposes plaintext secrets, which pulls data that should not enter the context into it.
- **Do not execute or probe executables on the user's machine yourself** (`command run`, running `npx` / `uvx` / binaries by hand) to check whether an MCP server is installed properly. Trust the host state for whether it is installed; only run this during troubleshooting when the user asks (see §4 Verify).
- The install source comes from the user. Before installing a third-party zip or http link, read the source back to the user once to confirm it.

## 2. Plugins

### 2.1 Command entry

```bash
npx @astravia-org/plugin-cli add <npm-package|./local.zip|https://…/x.zip|.>
npx @astravia-org/plugin-cli reload <plugin-id>
```

`.` means "the current plugin project" (it is packed first). Add `--json` to make the result easy to parse.

When npx is unavailable or offline, use the same CLI bundled in the system "Plugin Workbench" plugin: first run `plugins.query` → `{"operation":"get","id":"plugin-workbench"}` to get `rootPath`, then

```bash
node "{workbenchRoot}/agent/cli/astravia-plugin-cli.js" add <source> --json
```

The CLI does not write to the plugin directory itself. It hands the request to the running host, which validates, asks for approval, and installs. npm packages are downloaded with lifecycle scripts disabled, and only the archive declared in `package.json#astravia.archive` is extracted.

### 2.2 Reload after installing (the core of this skill)

- **First install**: the host enables the plugin directly and prints `Installed <id>@<version>.` That is the end.
- **Upgrading an installed plugin**: the host parks the new version as **pending** and prints

  ```
  Installed <id>@<old>. Update <new> is pending reload. Run `astravia-plugin-cli reload <id>` to apply it.
  ```

  At this point the plugin **is still running the old code**. The install is not finished; reload right away:

  ```bash
  npx @astravia-org/plugin-cli reload <plugin-id>
  ```

What to check under `--json` (do not rely on the human-readable text):

| Field | Meaning | Action |
| --- | --- | --- |
| `result.plugin.pendingVersion` is non-empty | A new version is waiting to be applied | **Must** `reload` |
| `reload` returns `plugin.activeVersion` | The version now in effect | Should equal the version just installed; otherwise report the anomaly |

Reload goes through the same host approval flow as the UI. The new version takes effect only after the user confirms.

### 2.3 Hot reload is the exception

When changing an **installed plugin**, or when the target is a project under development, first run `plugins.query` → `get <id>`:

- The result contains `devWatch` → hot reload is on, and the plugin reloads automatically after a successful source build. **Do not** reload and do not reinstall.
- No `devWatch` → follow the normal flow in §2.1 / §2.2.

For development iteration (not installation) you can turn on hot reload directly: run `npx @astravia-org/plugin-cli watch` in the plugin project directory, and `--stop` to turn it off.

### 2.4 Equivalent calls without the CLI

```json
plugins.manage {"operation":"install-from-url","url":"https://…/x.zip"}
plugins.manage {"operation":"reload","id":"<plugin-id>"}
```

For a local path, use `install-from-path` (the zip's absolute path + `"enable": true`). If the target is a project in the Plugin Workbench, instead guide the user to click "Apply to Astravia" in the panel; that path shows no confirmation.

### 2.5 Exit codes

`0` success · `2` bad arguments · `3` cannot reach the host (Astravia is not running, or `ASTRAVIA_CONFIG_DIR`/`ASTRAVIA_HOME` points at another environment) · `4` the host refused (permissions, id conflict, system plugins cannot be overwritten) · `5` other failures. On `3`, first ask the user to confirm the Astravia desktop app is running in the foreground; do not keep retrying.

### 2.6 Plugins in the capability market

There is no agent-side action that installs a market plugin by slug. Open the capability market page with `navigation.open` and let the user click Install; afterwards verify as in §2.7.

### 2.7 Verify

`plugins.query` → `{"operation":"get","id":"<id>"}`. Confirm `enabled === true`, `activeVersion` is the target version, and `pendingVersion` is absent.

## 3. Skill

### 3.1 From the capability market

```json
skills.manage {"operation":"install-from-market","type":"skill","slug":"<slug>"}
```

`type` is `"skill"`. **If you are not sure of the slug, do not guess**: open the capability market with `navigation.open`, let the user pick, and install with the exact slug.

Skills need no reload; they appear on the Abilities page once installed. Verify with `skills.query {"operation":"manifest"}`: the target name is in the list and `enabled: true`.

### 3.2 Local or author-written Skills

Do not hand-build directories and manifests here. Follow the `create-skill` skill (global `~/.astravia/skills/<name>/`, project `<root>/.astravia/skills/<name>/`, and plugin `agent/skills/<name>/` each register differently).

### 3.3 Enable, disable, uninstall

```json
skills.manage {"operation":"set-enabled","name":"<name>","enabled":false}
skills.manage {"operation":"uninstall","name":"<name>"}
```

Before uninstalling, check the real `type` with `skills.query manifest`; the host rejects a mismatched type outright.

## 4. MCP servers

### 4.1 Decide the install scope first

`mcp.manage`'s `scope` defaults to `global` (the file in the user's home directory); `project` writes to the project's own config file `<project root>/.astravia/mcp.json`, which goes into version control.

- If the user did not say and there is a current project directory, **ask first**: use it only on this machine, or also for people in this repository.
- Choosing project scope requires the absolute path `cwd` of the local project root; remote projects (`ssh://`) cannot install project scope, so explain why directly.
- Project-layer files go into the repository, so values in `env` / `headers` may only be written as `${VAR}` references; never write plaintext secrets.
- When reporting the result, state which layer it landed in; otherwise the user may think it was installed into the project when it actually went to the global file.
- Capabilities installed from the market can currently only be installed globally; explain that honestly if the user asks.

```json
mcp.manage {"operation":"upsert","name":"filesystem",
  "data":{"command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","/abs/dir"]}}

mcp.manage {"operation":"upsert","name":"remote",
  "data":{"type":"http","url":"https://example.com/mcp","headers":{"Authorization":"Bearer …"}}}
```

- The default is stdio; a remote server must say `"type":"http"` explicitly. Optional fields: `env`, `cwd`, `disabled`, `autoApprove`, `startupTimeout`, `debug`.
- **Get secrets only from the user**, put them in `env` / `headers`, and do not write them into repository files or echo them in the chat.
- `upsert` overwrites an entry with the same name. Use it to update a config; do not remove and re-add.
- Verify with `mcp.query {"operation":"get","name":"<name>"}` returning the config (secret fields are redacted). Only when the user explicitly asks you to troubleshoot, or the host reports a start failure, run `command args` once in a terminal to see the error; that is a diagnostic step, not a default post-install verification, and do not use it to retry repeatedly.
- Disable / delete with `mcp.manage set-enabled` / `remove`.
- Tools from a newly installed MCP server may not appear in the **current session** until the host reconnects. That is not an install failure; do not reinstall to make the tools appear.

## 5. Report

When the install is done, tell the user: what type was installed, the id/name and version, **whether a reload ran and the activeVersion after it**, the verification result, and any step the user rejected or that could not run. Do not report "install request submitted" as "installed successfully".
