import type { PluginAppActionRegistration, PluginAppActionUsage, PluginContext } from "@astravia-org/plugin-sdk";

const DOMAIN_USAGE = {
	general: {
		target: "Astravia Desktop general settings",
		useWhen: "Query or adjust Astravia's default workspace, notifications, and default execution mode.",
		avoidWhen:
			"Changing project configuration or the execution parameters of the current command, or turning off the sandbox on your own to finish a task.",
		alternatives:
			"Use file tools for project configuration; use the matching command or session capability for a one-off run.",
	},
	agent: {
		target: "Astravia Desktop Agent experimental settings",
		useWhen: "Query or adjust Astravia's experimental toggles such as input prediction, CLI, and skill extensions.",
		avoidWhen:
			"Writing Agent programs, adjusting the current task plan, creating sub-Agents, or changing Agent configuration inside a project.",
		alternatives: "Use repository tools for development work; use sub-Agent tools for task collaboration.",
	},
	appearance: {
		target: "Astravia Desktop's own appearance and interface language",
		useWhen:
			"The user wants to query or change the theme, light/dark mode, pointer, or interface language of the Astravia window.",
		avoidWhen:
			"Building dark mode for a web page, changing a design file's colors, translating documents, or asking for this reply in a certain language.",
		alternatives:
			"For a web page, change the project's styles; for design files, use design tools; for reply language, just follow the user's request.",
	},
	navigation: {
		target: "Page and settings navigation inside Astravia Desktop",
		useWhen: "The user wants to open a page, a settings category, or the new session entry in Astravia.",
		avoidWhen:
			"Opening a URL, previewing a web page under development, viewing files, or jumping to a page on your own to introduce a feature.",
		alternatives:
			"Use the browser for URLs; use project tools for project previews; for feature questions, query first and then explain.",
	},
	projects: {
		target: "Astravia Desktop sidebar projects and their session history",
		useWhen: "Query Astravia projects or sessions, or manage projects in the sidebar at the user's request.",
		avoidWhen:
			"Scaffolding code such as React, editing the current repository, deleting directories on disk, or automatically registering ordinary development work as a sidebar project.",
		alternatives:
			"For development, use file tools and project scaffolding; for independent tasks, use the applicable sub-Agent tool.",
	},
	"batch-tasks": {
		target: "Persistent projects and subtasks on the Astravia Desktop batch tasks page",
		useWhen:
			"The user wants to query or manage Astravia batch tasks, or explicitly asks to set up the work as a Astravia batch execution project.",
		avoidWhen:
			"Ordinary multi-step tasks, bulk file edits, the current session's todo list, or creating a persistent batch project just to run things in parallel.",
		alternatives:
			"For the current task, use todo and file tools; when there is genuinely independent, complex work, use sub-Agent tools.",
	},
	scheduler: {
		target: "Persistent scheduled Agent tasks managed by Astravia Desktop",
		useWhen:
			"The user asks Astravia to run a task later or on a schedule, or to query or change existing Astravia scheduled tasks.",
		avoidWhen:
			"Implementing timers or cron in application code, debugging server scheduling, or discussing a plan without asking for an automated task.",
		alternatives:
			"For scheduling in code, change the relevant project; for planning questions, explain directly without creating a scheduled task.",
	},
	models: {
		target: "Model providers and default model configured in Astravia Desktop",
		useWhen: "Query or manage the model and provider configuration Astravia uses.",
		avoidWhen:
			"Changing model-calling code in the user's application, training models, comparing model concepts, or changing the global default model without being asked.",
		alternatives:
			"For model integration in a project, change the project's configuration and code; answer conceptual questions directly.",
	},
	mcp: {
		target: "Astravia Desktop MCP server connection configuration",
		useWhen: "The user wants to add, configure, start/stop, or query MCP servers in Astravia.",
		avoidWhen:
			"Calling a tool of an already connected MCP, developing an MCP server, or installing a server on your own just because a tool is currently missing.",
		alternatives:
			"To call tools, use tool_search and the connected MCPs; to develop a server, use repository tools.",
	},
	skills: {
		target: "Skill and scene install records on the Astravia Desktop Abilities page",
		useWhen: "Query, install, enable/disable, or uninstall Skills or scenes used by Astravia.",
		avoidWhen:
			"Using a Skill that is already available, writing a SKILL.md, or installing something on your own just because the task involves a capability.",
		alternatives: "To use an existing ability, call invoke_skill; to author a Skill, edit its project files.",
	},
	plugins: {
		target: "Astravia Desktop installed plugins and the plugin install flow",
		useWhen: "The user asks to install, query, enable/disable, reload, or uninstall plugins in Astravia.",
		avoidWhen:
			"Installing IDE, browser, or framework plugins; editing plugin source code; triggering a reinstall when ordinary hot reload already applies the change.",
		alternatives:
			"Other software uses its own install method; for Astravia plugin development, follow the Plugin Workbench hot reload or reinstall flow first.",
	},
	knowledge: {
		target: "Astravia Desktop knowledge base collections and document processing configuration",
		useWhen:
			"The user wants to query or manage Astravia knowledge bases, import material, or adjust the knowledge base processing flow.",
		avoidWhen:
			"Answering general-knowledge questions, searching the content of a mounted knowledge base, or creating ordinary Markdown documents.",
		alternatives:
			"For content search, use kb_filter_by_tags, kb_list_available_tags, and file tools; to write knowledge pages, use kb_write_page.",
	},
	shortcuts: {
		target: "Astravia Desktop global shortcut and quick panel settings",
		useWhen: "The user wants to query or change Astravia's shortcut bindings, quick panel trigger, or post-send behavior.",
		avoidWhen: "Implementing keyboard interaction for a web page, changing IDE shortcuts, or discussing keyboard usage.",
		alternatives:
			"For interaction in code, change the project; for other apps, use their settings; answer usage questions directly.",

	},
	im: {
		target: "Astravia Desktop IM connections and channel configuration",
		useWhen: "Query or configure Astravia's IM integrations such as Feishu and WeChat, and their running status.",
		avoidWhen:
			"Sending ordinary messages or attachments, developing chat software, or automatically connecting a chat platform the user mentioned to Astravia.",
		alternatives:
			"To deliver attachments over the current IM, use im_send_attachment; for message operations, use the matching channel capability; for software development, change the project.",
	},
	webhook: {
		target: "Astravia Desktop Webhook push endpoint configuration",
		useWhen: "The user wants to query or configure the Webhook endpoints Astravia uses to send notifications.",
		avoidWhen: "Developing business Webhooks, calling external APIs, or just being asked to send a single message.",
		alternatives:
			"For business Webhooks, change the project; for one-off external operations, use the target service's capability.",
	},
	downloads: {
		target: "Task records in the Astravia Desktop download center",
		useWhen: "The user wants to query or manage existing tasks in Astravia's download center.",
		avoidWhen: "Downloading arbitrary web files, installing project dependencies, or finding files in the downloads folder.",
		alternatives:
			"For file downloads, use the matching download capability; for dependencies, use the package manager; for local files, use file tools.",
	},
	storage: {
		target: "Disk usage and regenerable content of the Astravia Desktop data directory (~/.astravia)",
		useWhen:
			"The user wants to know how much space Astravia takes up, or to clean up Astravia's caches, idle dependencies, and build artifacts.",
		avoidWhen:
			"Cleaning up the whole computer, other apps, or files in the user's own repositories; deleting user content such as conversations and knowledge bases.",
		alternatives:
			"For user repositories, use file tools and the package manager; for knowledge bases, use knowledge; the user deletes conversations in the sidebar.",
	},
	updater: {
		target: "Version updates of the Astravia Desktop app itself",
		useWhen: "The user wants to check for, download, or install a new version of Astravia itself, or control an existing update task.",
		avoidWhen: "Updating project dependencies, changing source code, upgrading other apps, or updating plugins.",
		alternatives:
			"For project upgrades, use the package manager; for plugin updates, use plugin management; other software uses its own update mechanism.",
	},
} satisfies Record<string, PluginAppActionUsage>;

/** Keep routing text separate from searchable capability text and from execution/approval policy. */
export function createAstraviaActionRegistrar(ctx: PluginContext, domain: keyof typeof DOMAIN_USAGE) {
	return <TInput>(registration: PluginAppActionRegistration<TInput>) =>
		ctx.appActions.register({ ...registration, usage: DOMAIN_USAGE[domain] });
}
