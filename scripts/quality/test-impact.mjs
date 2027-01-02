/**
 * Fast, task-scoped test selection for local development and coding agents.
 * CI uses the same file-level selection through test:changed on each supported platform.
 *
 * Usage:
 *   bun run test:impact
 *   bun run test:impact -- packages/ai/src/provider.ts packages/ai/test/provider.test.ts
 *   bun run test:impact --dry-run -- packages/ai/src/provider.ts
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import {
	buildableTestDependencies,
	changedFiles,
	isDirectRun,
	ok,
	parseFileSelectionArgs,
	repoRoot,
	runBun,
	WORKSPACE_PACKAGES,
	walkFiles,
} from "./lib.mjs";

const ROOT_GLOBAL_TEST_FILES = new Set([
	"biome.json",
	"biome.jsonc",
	"bun.lock",
	"package.json",
	"turbo.json",
	"tsconfig.base.json",
	"tsconfig.json",
]);
const CODE_FILE_PATTERN = /\.(?:[cm]?[jt]sx?)$/i;
const TEST_FILE_PATTERN = /(?:^|\/)(?:test|tests|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const PACKAGE_CONFIG_PATTERN =
	/(?:^|\/)(?:package\.json|vitest\.config\.[cm]?[jt]s|vite\.config\.[cm]?[jt]s|tsconfig(?:\.[^.]+)?\.json)$/i;
const RUNTIME_CONTRACT_PATTERN = /(?:^|\/)plugin\.json$/i;
const QUALITY_GATES_TEST = "scripts/quality/quality-gates.test.mjs";
const PLUGIN_MANIFESTS_TEST = "scripts/quality/plugin-manifests.test.mjs";
const WORKFLOW_CONTRACT_TESTS = new Map([
	[".github/workflows/desktop-packaged.yml", ["scripts/quality/desktop-packaging-scope.test.mjs"]],
	// 桌面与手机各一条发布链路，各自的契约测试分开钉：改 desktop-release 不该把
	// 手机端一起拖进来跑，反之亦然。上传到 R2 的 workflow 两条链共用，两边都测。
	[".github/workflows/desktop-release.yml", ["scripts/quality/desktop-release-workflow.test.mjs"]],
	[".github/workflows/client-mobile-release.yml", ["scripts/quality/client-mobile-release-workflow.test.mjs"]],
	[
		".github/workflows/upload-release-to-r2.yml",
		["scripts/quality/desktop-release-workflow.test.mjs", "scripts/quality/client-mobile-release-workflow.test.mjs"],
	],
	[".github/workflows/deploy-website.yml", ["scripts/quality/desktop-release-workflow.test.mjs"]],
	[".github/workflows/pr-quality.yml", ["scripts/quality/pr-quality.test.mjs"]],
	[".github/workflows/pr-automation.yml", ["scripts/quality/pr-auto-merge.test.mjs"]],
	[".github/workflows/promote-dev-to-main.yml", ["scripts/quality/promote-dev-to-main.test.mjs"]],
]);

/**
 * Keep narrowly reviewed source-to-test mappings here when Vitest's dependency
 * graph is unavailable or substantially broader than the component contract.
 * Mapped tests must exercise the source through its production contract or public
 * host path. Unmapped sources and public exports retain dependency-based selection.
 */
const MODEL_SELECTOR_VIEW_TEST = "src/renderer/domains/conversation/components/ModelSelectorView.test.tsx";
const TEAM_MODEL_SELECTOR_TEST = "src/renderer/domains/conversation/connectors/team/TeamModelSelector.test.tsx";
const ACTIVITY_PANEL_TABS_TEST = "src/renderer/domains/activity-panel/components/ActivityPanel.live-tabs.test.tsx";
const FILE_TREE_CREATE_RENAME_TEST = "src/renderer/domains/file-explorer/components/file-tree-create-rename.test.tsx";
const FILE_TREE_RENAME_FLOW_TEST = "src/renderer/domains/file-explorer/rename-flow.test.tsx";
const FILE_TREE_VIEW_TEST = "src/renderer/domains/file-explorer/FileTreeView.test.tsx";
const IME_GUARD_TEST = "src/renderer/domains/file-explorer/ime-guard.test.ts";
const RENAME_CARET_TEST = "src/renderer/domains/file-explorer/rename-caret.test.tsx";
const RENAME_UNCONTROLLED_TEST = "src/renderer/domains/file-explorer/rename-uncontrolled.test.tsx";
const desktopTests = (...tests) => ({ workspaceKey: "desktop", tests });
const goalTests = {
	workspaceKey: "coding-agent",
	tests: [
		"test/composition/continuation-orchestration.test.ts",
		"test/composition/goal-execution.test.ts",
		"test/features/goal/goal-session-extension.test.ts",
	],
};
const EXPLICIT_SOURCE_TESTS = new Map([
	["apps/desktop/src/renderer/remote-desktop-host.ts", desktopTests("src/renderer/remote-desktop-host.test.ts")],
	[
		"packages/plugins/plugin-sdk/src/index.ts",
		desktopTests("src/renderer/domains/plugins/runtime/plugin-official-agent.test.ts"),
	],
	[
		"packages/plugins/plugin-sdk/src/official.ts",
		desktopTests("src/renderer/domains/plugins/runtime/plugin-official-agent.test.ts"),
	],
	[
		"packages/ai/src/providers/google-stream/request.ts",
		{ workspaceKey: "ai", tests: ["test/google-native-adapters.test.ts"] },
	],
	["packages/coding-agent/src/features/goal/goal-feature.ts", goalTests],
	["packages/coding-agent/src/features/goal/goal-runtime.ts", goalTests],
	["packages/coding-agent/src/features/goal/goal-session-extension.ts", goalTests],
	[
		"apps/desktop/src/renderer/domains/conversation/connectors/team/TeamModelSelector.tsx",
		desktopTests(TEAM_MODEL_SELECTOR_TEST),
	],
	[
		"packages/theme-ui/src/chat/ModelSelectorTrigger.tsx",
		desktopTests(MODEL_SELECTOR_VIEW_TEST, TEAM_MODEL_SELECTOR_TEST),
	],
	["packages/ui/src/dropdown-menu.tsx", desktopTests(MODEL_SELECTOR_VIEW_TEST)],
	["packages/theme-ui/src/chat/ModelSelectorView.tsx", desktopTests(MODEL_SELECTOR_VIEW_TEST)],
	["packages/theme-ui/src/chat/index.ts", desktopTests(MODEL_SELECTOR_VIEW_TEST)],
	// 相对时间标签由桌面包装层传入界面语言；测试既断言 theme-ui 的公共函数，也渲染包装组件。
	[
		"packages/theme-ui/src/chat/MessageActions.tsx",
		desktopTests("src/renderer/domains/conversation/components/message-list/RelativeTimeLabel.i18n.test.tsx"),
	],
	[
		"packages/theme-ui/src/overlays/UpdateCheckerView.tsx",
		desktopTests("src/renderer/shared/components/UpdateChecker.test.tsx"),
	],
	[
		"packages/theme-ui/src/settings/ModelsFetchedModelsDrawerView.tsx",
		desktopTests("src/renderer/domains/settings/components/ModelsFetchedModelsDrawer.test.tsx"),
	],
	// 设置包 barrel 新增的导出由这个桌面测试从 `@astravia-org/theme-ui/settings` 消费。
	[
		"packages/theme-ui/src/settings/index.ts",
		desktopTests("src/renderer/domains/settings/components/ModelsFetchedModelsDrawer.test.tsx"),
	],
	// E2E 规格不是单元测试，改动它时由更新模块的单测顶上，不落空选。
	[
		"apps/desktop/e2e/updater.e2e.ts",
		desktopTests("src/main/updater-service.test.ts", "src/main/updater-engine.test.ts"),
	],
	// 待办活动页是纯展示组件，行为由桌面侧的 builtin tab 测试驱动（含清空入口）。
	[
		"packages/theme-ui/src/activity/TodoTabPanelView.tsx",
		desktopTests("src/renderer/domains/activity-panel/builtins/todo-tab.test.tsx"),
	],
	// 压缩摘要与队列卡片都是纯展示组件，排版、撤回入口由桌面侧消费方测试驱动；
	// 它们自身没有可单独装载的测试，不映射的话相关测试选择会落空。
	[
		"packages/theme-ui/src/chat/CompactionStepView.tsx",
		desktopTests("src/renderer/domains/conversation/components/blocks/CompactionBlock.test.tsx"),
	],
	[
		"packages/theme-ui/src/chat/QueueCardView.tsx",
		desktopTests("src/renderer/domains/conversation/components/command-panel/CommandPanelView.test.tsx"),
	],
	// 更新说明的两个视图与 barrel 导出各自有 SSR 契约测试；不映射的话，
	// 它们在 theme-ui 里的「相关测试」会被上方那批 direct 测试排空，选择直接落空。
	[
		"packages/theme-ui/src/overlays/release-note.ts",
		{ workspaceKey: "theme-ui", tests: ["src/overlays/release-note.test.ts"] },
	],
	[
		"packages/theme-ui/src/overlays/UpdateCheckerView.tsx",
		{ workspaceKey: "theme-ui", tests: ["src/overlays/UpdateCheckerView.test.tsx"] },
	],
	[
		"packages/theme-ui/src/overlays/UpdateRestartDialogView.tsx",
		{ workspaceKey: "theme-ui", tests: ["src/overlays/UpdateRestartDialogView.test.tsx"] },
	],
	[
		"packages/theme-ui/src/overlays/index.ts",
		{ workspaceKey: "theme-ui", tests: ["src/overlays/UpdateCheckerView.test.tsx"] },
	],
	// Markdown 组件只被桌面侧的渲染预算测试装载，theme-ui 内没有能选到的消费方测试。
	[
		"packages/theme-ui/src/markdown/MarkdownContent.tsx",
		desktopTests("src/renderer/domains/conversation/components/blocks/MarkdownRenderBudget.test.tsx"),
	],
	[
		"packages/theme-ui/src/markdown/streaming.ts",
		{ workspaceKey: "theme-ui", tests: ["src/markdown/streaming.test.ts"] },
	],
	// TabBar 的右键菜单与文件树新建/重命名的输入法保护都没有 theme-ui 内部测试，
	// 它们的行为由桌面侧穿过真实组件的集成测试钉住。
	["packages/theme-ui/src/shared/TabBar.tsx", desktopTests(ACTIVITY_PANEL_TABS_TEST)],
	[
		"packages/theme-ui/src/shared/useImeCompositionGuard.ts",
		desktopTests(IME_GUARD_TEST, FILE_TREE_CREATE_RENAME_TEST, FILE_TREE_RENAME_FLOW_TEST),
	],
	["packages/theme-ui/src/file-explorer/FileTreeCreateRow.tsx", desktopTests(FILE_TREE_CREATE_RENAME_TEST)],
	[
		"packages/theme-ui/src/file-explorer/FileTreeNodeView.tsx",
		desktopTests(
			FILE_TREE_CREATE_RENAME_TEST,
			FILE_TREE_RENAME_FLOW_TEST,
			RENAME_CARET_TEST,
			RENAME_UNCONTROLLED_TEST,
		),
	],
	[
		"packages/theme-ui/src/file-explorer/FileTreeView.tsx",
		desktopTests(FILE_TREE_VIEW_TEST, FILE_TREE_RENAME_FLOW_TEST),
	],
	["packages/theme-ui/src/file-explorer/drop-payload.ts", desktopTests(FILE_TREE_VIEW_TEST)],
	["packages/theme-ui/src/shared/index.ts", desktopTests(ACTIVITY_PANEL_TABS_TEST, FILE_TREE_CREATE_RENAME_TEST)],
	// 官方 API 与主题 SDK 是纯契约包（plugin-sdk 没有测试入口，theme-sdk 只有类型检查），
	// 它们的消费方测试在桌面与 theme-ui 侧：官方技能 API 的参数形状、侧栏导航项与页头标题键。
	[
		"packages/plugins/plugin-sdk/src/official.ts",
		desktopTests("src/renderer/domains/plugins/runtime/plugin-official-skills.test.ts"),
	],
	["packages/theme-sdk/src/sidebar/types.ts", desktopTests("src/renderer/root-layout/nav-route-prefetch.test.ts")],
	// 顶栏动作区的「常驻按钮组变体」没有 theme-ui 内部测试：它的可观察行为（Windows 上不画底）
	// 由桌面侧穿过真实顶栏的窄窗集成测试与 theme-ui 的 platform 契约测试一起钉住。
	[
		"packages/theme-ui/src/chat/HeaderActionBarView.tsx",
		desktopTests("src/renderer/domains/header-actions/HeaderActionBarView.narrow.test.tsx"),
	],
	[
		"packages/theme-ui/src/chat/HeaderActionOverflowMenu.tsx",
		desktopTests("src/renderer/domains/header-actions/HeaderActionBarView.narrow.test.tsx"),
	],
	[
		"packages/theme-sdk/src/app-shell/types.ts",
		{ workspaceKey: "theme-ui", tests: ["src/app-shell/PageHeaderContent.test.tsx"] },
	],
	// plugin-sdk 没有自己的测试入口，它的公开 UI 契约由 theme-ui 的导出面测试钉住。
	["packages/plugins/plugin-sdk/src/ui.ts", { workspaceKey: "theme-ui", tests: ["src/plugin-ui/exports.test.ts"] }],
	// 插件桌面操控 facade 的权限校验在桌面侧插件上下文中验证。
	[
		"packages/plugins/plugin-sdk/src/context.ts",
		desktopTests("src/renderer/domains/plugins/runtime/plugin-context-desktop-control.test.ts"),
	],
	[
		"packages/plugins/plugin-sdk/src/desktop-control.ts",
		desktopTests("src/renderer/domains/plugins/runtime/plugin-context-desktop-control.test.ts"),
	],
	[
		"packages/plugins/plugin-sdk/src/permissions.ts",
		desktopTests(
			"src/renderer/domains/plugins/runtime/plugin-context-desktop-control.test.ts",
			"src/renderer/domains/plugins/runtime/plugin-context-browser.test.ts",
		),
	],
]);

/**
 * 平台原生包由 `src/main/speech-input/supported-platforms.json` 按平台表动态选包，源码里没有
 * 静态 import，锁文件变动时上面那条 import 扫描找不到使用点。这里声明它们各自的契约测试：
 * 两份测试钉住「平台标签 → 原生包名」映射与打包 externals，删掉任何一侧都会失败。
 */
const PLATFORM_NATIVE_PACKAGE_TESTS = [
	"scripts/packaged-native-dependencies.test.mjs",
	"src/main/speech-input/platforms.test.ts",
];
const EXPLICIT_DEPENDENCY_SOURCES = new Map([
	["sherpa-onnx-win-x64", PLATFORM_NATIVE_PACKAGE_TESTS],
	["sherpa-onnx-darwin-arm64", PLATFORM_NATIVE_PACKAGE_TESTS],
	["sherpa-onnx-darwin-x64", PLATFORM_NATIVE_PACKAGE_TESTS],
	// 图标集合由 Tailwind/Iconify 按 class 解析，桌面源码没有静态 import；
	// 依赖变动由文件树图标渲染测试覆盖。
	[
		"@iconify-json/vscode-icons",
		[
			"src/renderer/domains/file-explorer/FileTreeView.test.tsx",
			"src/renderer/domains/file-explorer/file-explorer-display.flow.test.tsx",
		],
	],
]);

/**
 * 下线的源码在变更集里是删除状态，没有 import 图可分析。登记它留下的契约继续由哪些测试钉住，
 * 删除才可能通过选择阶段；没有登记的删除仍然直接失败。
 */
const RETIRED_SCENE_TESTS = desktopTests(
	"src/main/abilities/open-marketplace/marketplace-schema.test.ts",
	"src/renderer/domains/abilities/components/detail/AbilityDetailBlocks.test.tsx",
);
/**
 * 旧的全屏开关 hook 已并入 `useActivityTabMaximize`：删掉它时，
 * 行为由新 hook 的单测与按钮组件测试接管，不能让删除本身变成「无关联测试」。
 */
const RETIRED_FULLSCREEN_TOGGLE_TESTS = desktopTests(
	"src/renderer/domains/activity-panel/hooks/useActivityTabMaximize.test.tsx",
	"src/renderer/domains/activity-panel/components/FullScreenToggleButton.test.tsx",
);
/**
 * 侧栏更新入口搬进 `update/` 并自带进度环后，旧的按钮实现与主题层图标组件一起下线。
 * 入口的各阶段行为由 hook 单测钉，位置与「只保留一份实现」由结构断言钉。
 */
const RETIRED_SIDEBAR_UPDATE_TESTS = desktopTests(
	"src/renderer/domains/project/components/sidebar/update/useSidebarUpdateButtonModel.test.ts",
	"src/renderer/domains/project/components/sidebar/sidebar-update-entry.test.ts",
);
/**
 * 内置图标收敛到 monogram 后，旧 classic / pixel 位图与设置页的旧预览图一起下线。
 * 图标 id → 预览 → 主进程落盘这条链由这三条测试分别钉住。
 */
const RETIRED_APP_ICON_TESTS = desktopTests(
	"src/shared/app-icon.test.ts",
	"src/renderer/domains/settings/app-icon-previews.test.ts",
	"src/main/app-icon/app-icon-service.test.ts",
);
/**
 * 「检查更新」从通用设置搬进关于页：旧用例删除后，版本行、下载进度与更新详情
 * 由关于页的组件测试继续钉住。
 */
const RETIRED_UPDATER_SETTINGS_TESTS = desktopTests("src/renderer/domains/settings/components/AboutSettings.test.tsx");
const RETIRED_PERMISSIONS_TESTS = desktopTests(
	"src/renderer/domains/abilities/components/detail/PluginPermissionsStage.test.tsx",
);
/** 首次引导不再包含系统权限步，引导步骤顺序与跳过逻辑由 steps 测试继续钉住。 */
const RETIRED_SETUP_WIZARD_PERMISSIONS_TESTS = desktopTests("src/renderer/domains/setup-wizard/steps.test.ts");
const RETIRED_CODEMODE_TESTS = desktopTests(
	"src/renderer/domains/conversation/components/blocks/ToolCallBlock.codemode.test.tsx",
	"src/renderer/domains/conversation/session-conversation/MessageListFooter.test.tsx",
);
const RETIRED_AGENT_TEAM_DIRECTORY_TESTS = desktopTests("src/renderer/shared/agent-teams/agent-team-directory.test.ts");
const RETIRED_SIDECAR_PROXY_TESTS = desktopTests("src/main/proxy/system-proxy-env.test.ts");
const RETIRED_PLUGIN_PACKAGE_OPEN_TESTS = desktopTests(
	"src/main/plugins/plugin-package-open-queue.test.ts",
	"src/renderer/domains/abilities/components/PluginPackageInstallHost.test.tsx",
);
const RETIRED_CONTEXT_PRESSURE_TESTS = {
	workspaceKey: "coding-agent",
	tests: ["test/runtime-core/context-runtime.test.ts"],
};
/**
 * 旧的插件结果卡片展示与 presentTurn 测试下线后，插件消息映射、
 * turn-start 广播与消息列表底部宿主渲染由这些回归测试继续钉住。
 */
const RETIRED_PLUGIN_TURN_TESTS = desktopTests(
	"src/renderer/domains/conversation/session-conversation/MessageListFooter.test.tsx",
	"src/renderer/domains/plugins/runtime/plugin-host-bridge.team-conversation.test.ts",
	"src/renderer/domains/plugins/runtime/plugin-conversation-messages.test.ts",
);
/** 内容创作设置页删除自绘外壳样式后，导航与布局约定由设置页测试继续钉住。 */
const RETIRED_CONTENT_CREATION_SETTINGS_TESTS = {
	workspaceKey: "presets/content-creation",
	tests: ["test/settings-view.dom.test.tsx"],
};
const RETIRED_SOURCE_TESTS = new Map([
	["apps/desktop/src/main/im-host/proxy-env.ts", RETIRED_SIDECAR_PROXY_TESTS],
	["apps/desktop/src/main/im-host/proxy-env.test.ts", RETIRED_SIDECAR_PROXY_TESTS],
	["apps/desktop/src/main/plugins/plugin-package-open-service.ts", RETIRED_PLUGIN_PACKAGE_OPEN_TESTS],
	["apps/desktop/src/main/plugins/plugin-package-open.test.ts", RETIRED_PLUGIN_PACKAGE_OPEN_TESTS],
	["apps/desktop/src/main/plugins/plugin-package-open.ts", RETIRED_PLUGIN_PACKAGE_OPEN_TESTS],
	["packages/coding-agent/src/compaction/context-pressure-reduction.ts", RETIRED_CONTEXT_PRESSURE_TESTS],
	["packages/coding-agent/test/context-pressure-reduction.test.ts", RETIRED_CONTEXT_PRESSURE_TESTS],
	[
		"apps/desktop/src/renderer/domains/conversation/components/message-list/PluginTurnCard.test.tsx",
		RETIRED_PLUGIN_TURN_TESTS,
	],
	[
		"apps/desktop/src/renderer/domains/conversation/components/message-list/PluginTurnCard.tsx",
		RETIRED_PLUGIN_TURN_TESTS,
	],
	["apps/desktop/src/renderer/domains/conversation/services/plugin-turn.test.ts", RETIRED_PLUGIN_TURN_TESTS],
	[
		"apps/desktop/src/renderer/domains/plugins/runtime/plugin-host-bridge.present-turn.test.ts",
		RETIRED_PLUGIN_TURN_TESTS,
	],
	["apps/desktop/src/renderer/shared/conversation/plugin-turn.ts", RETIRED_PLUGIN_TURN_TESTS],
	[
		"packages/plugins/presets/content-creation/src/settings/settings-shell.css",
		RETIRED_CONTENT_CREATION_SETTINGS_TESTS,
	],
	[
		"apps/desktop/src/renderer/domains/abilities/components/detail/PluginPermissionsView.tsx",
		RETIRED_PERMISSIONS_TESTS,
	],
	[
		"apps/desktop/src/renderer/domains/setup-wizard/components/steps/PermissionsStep.tsx",
		RETIRED_SETUP_WIZARD_PERMISSIONS_TESTS,
	],
	["apps/desktop/src/renderer/domains/conversation/components/codemode/CodemodeBadge.tsx", RETIRED_CODEMODE_TESTS],
	["apps/desktop/src/renderer/domains/conversation/session-conversation/CodemodeTurnCard.tsx", RETIRED_CODEMODE_TESTS],
	[
		"apps/desktop/src/renderer/domains/conversation/session-conversation/CodemodeTurnCard.test.tsx",
		RETIRED_CODEMODE_TESTS,
	],
	[
		"apps/desktop/src/renderer/domains/conversation/components/new-session/agent-team-directory.ts",
		RETIRED_AGENT_TEAM_DIRECTORY_TESTS,
	],
	["apps/desktop/build/icons/classic/default-win.png", RETIRED_APP_ICON_TESTS],
	["apps/desktop/build/icons/classic/default.ico", RETIRED_APP_ICON_TESTS],
	["apps/desktop/build/icons/classic/default.png", RETIRED_APP_ICON_TESTS],
	["apps/desktop/build/icons/pixel/travel-win.png", RETIRED_APP_ICON_TESTS],
	["apps/desktop/build/icons/pixel/work-win.png", RETIRED_APP_ICON_TESTS],
	["apps/desktop/src/renderer/domains/settings/assets/app-icons/default.png", RETIRED_APP_ICON_TESTS],
	["apps/desktop/src/renderer/domains/settings/assets/default.webp", RETIRED_APP_ICON_TESTS],
	["apps/desktop/src/renderer/domains/settings/assets/theme-lock.webp", RETIRED_APP_ICON_TESTS],
	["apps/desktop/src/renderer/domains/settings/assets/xianxia.webp", RETIRED_APP_ICON_TESTS],
	[
		"apps/desktop/src/renderer/domains/settings/components/GeneralSettingsView.updater.test.tsx",
		RETIRED_UPDATER_SETTINGS_TESTS,
	],
	["apps/desktop/src/renderer/domains/activity-panel/hooks/useFullScreenToggle.ts", RETIRED_FULLSCREEN_TOGGLE_TESTS],
	[
		"apps/desktop/src/renderer/domains/project/components/sidebar/SidebarUpdateButton.tsx",
		RETIRED_SIDEBAR_UPDATE_TESTS,
	],
	["apps/desktop/src/renderer/domains/skills/components/SceneCard.tsx", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/components/ScenesPage.tsx", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/components/SkillCard.tsx", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/components/SkillTagGroup.tsx", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/components/SkillToggleSwitch.tsx", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/components/SkillsPageView.tsx", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/hooks/useSkillsPageModel.ts", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/index.ts", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/lib/merge-scenes.test.ts", RETIRED_SCENE_TESTS],
	["apps/desktop/src/renderer/domains/skills/lib/merge-scenes.ts", RETIRED_SCENE_TESTS],
	["packages/theme-ui/src/chat/DefaultSceneCarousel.tsx", RETIRED_SCENE_TESTS],
	["packages/theme-ui/src/chat/SceneCard.tsx", RETIRED_SCENE_TESTS],
	["packages/theme-ui/src/sidebar/SidebarUpdateIcon.tsx", RETIRED_SIDEBAR_UPDATE_TESTS],
	["packages/theme-ui/src/skills/SceneCardView.tsx", RETIRED_SCENE_TESTS],
	["packages/theme-ui/src/skills/SkillCardView.tsx", RETIRED_SCENE_TESTS],
	["packages/theme-ui/src/skills/SkillDetailDialogView.tsx", RETIRED_SCENE_TESTS],
	["packages/theme-ui/src/skills/SkillTagGroupView.tsx", RETIRED_SCENE_TESTS],
	["packages/theme-ui/src/skills/SkillToggleSwitch.tsx", RETIRED_SCENE_TESTS],
]);

function workspaceForFile(file) {
	return [...WORKSPACE_PACKAGES]
		.sort((left, right) => right.dir.length - left.dir.length)
		.find((pkg) => file === pkg.dir || file.startsWith(`${pkg.dir}/`));
}

function parseBunCommand(command) {
	const match = command.trim().match(/^bun\s+(.+)$/u);
	return match ? match[1].trim().split(/\s+/u).filter(Boolean) : null;
}

function staticVitestArgs(command) {
	const normalized = command.replaceAll("\\", "/");
	const match = normalized.match(/^bun\s+\S*scripts\/quality\/run-vitest\.mjs(?:\s+(.*))?$/);
	if (!match) return null;
	return (match[1] ?? "")
		.trim()
		.split(/\s+/)
		.filter(Boolean)
		.filter((arg) => arg !== "--run");
}

function targetedTestConfiguration(testScript) {
	if (typeof testScript !== "string") return null;
	const commands = testScript.split(/\s*&&\s*/u);
	const vitestArgs = staticVitestArgs(commands.at(-1) ?? "");
	if (!vitestArgs) return null;
	const prerequisites = commands.slice(0, -1).map(parseBunCommand);
	if (prerequisites.some((command) => !command)) return null;
	return { prerequisites, vitestArgs };
}

function targetForWorkspace(grouped, workspace, selectionErrors) {
	let target = grouped.get(workspace.key);
	if (target) return target;
	const configuration = targetedTestConfiguration(workspace.scripts.test);
	if (!configuration) {
		selectionErrors.push(`${workspace.key} has no targeted Vitest entry point`);
		return null;
	}
	target = {
		key: workspace.key,
		dir: workspace.dir,
		packageName: workspace.name,
		prerequisites: configuration.prerequisites,
		vitestArgs: configuration.vitestArgs,
		directTests: [],
		relatedSources: [],
	};
	grouped.set(workspace.key, target);
	return target;
}

export function parseImpactArgs(args, root = repoRoot) {
	const dryRun = args.includes("--dry-run");
	const selection = parseFileSelectionArgs(
		args.filter((arg) => arg !== "--dry-run"),
		"origin/dev",
		root,
	);
	return { ...selection, dryRun };
}

function addTargetFile(grouped, workspace, relativeFile, selectionErrors) {
	if (!workspace.scripts.test) {
		selectionErrors.push(`${workspace.key} has no targeted test entry point for ${workspace.dir}/${relativeFile}`);
		return;
	}
	const target = targetForWorkspace(grouped, workspace, selectionErrors);
	if (!target) return;
	if (TEST_FILE_PATTERN.test(relativeFile)) target.directTests.push(relativeFile);
	else target.relatedSources.push(relativeFile);
}

/** CSS 的 `@import "pkg/..."` 不会被 TypeScript 解析，单独抽出来参与依赖归属。 */
function cssImportedSpecifiers(source) {
	return [...source.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/gu)].map((match) => match[1]);
}

function importedSpecifiers(file) {
	try {
		const source = readFileSync(file, "utf8");
		if (file.endsWith(".css")) return cssImportedSpecifiers(source);
		return ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => fileName);
	} catch {
		return [];
	}
}

function dependencyImporterFiles(workspace, dependencies) {
	const packageRoot = join(repoRoot, workspace.dir);
	return walkFiles(packageRoot, { extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".css"] })
		.map((absolute) => ({
			absolute,
			relative: relative(packageRoot, absolute).replaceAll("\\", "/"),
		}))
		.filter(({ relative: relativeFile }) => /^(?:src|test|tests|scripts)\//u.test(relativeFile))
		.filter(({ absolute }) =>
			importedSpecifiers(absolute).some((specifier) =>
				dependencies.some((dependency) => specifier === dependency || specifier.startsWith(`${dependency}/`)),
			),
		)
		.map(({ relative: relativeFile }) => relativeFile)
		.sort();
}

/** 构建配置（vite/vitest config）只被构建工具消费，没有源码 importer；改动由构建工具包自身的测试覆盖。 */
function workspaceHasSourceCode(workspace) {
	const packageRoot = join(repoRoot, workspace.dir);
	return walkFiles(packageRoot, { extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"] })
		.map((absolute) => relative(packageRoot, absolute).replaceAll("\\", "/"))
		.some((relativeFile) => /^(?:src|test|tests|scripts)\//u.test(relativeFile));
}

function dependencyConfigImporterFiles(workspace, dependencies) {
	const packageRoot = join(repoRoot, workspace.dir);
	return walkFiles(packageRoot, { extensions: [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"] })
		.map((absolute) => ({
			absolute,
			relative: relative(packageRoot, absolute).replaceAll("\\", "/"),
		}))
		.filter(({ relative: relativeFile }) => /^(?:vite|vitest)\.config\.[cm]?[jt]s$/u.test(relativeFile))
		.filter(({ absolute }) =>
			importedSpecifiers(absolute).some((specifier) =>
				dependencies.some((dependency) => specifier === dependency || specifier.startsWith(`${dependency}/`)),
			),
		)
		.map(({ relative: relativeFile }) => relativeFile);
}

function companionTest(file, pathExists) {
	if (TEST_FILE_PATTERN.test(file)) return file;
	const extension = file.match(/\.[^./]+$/u)?.[0];
	if (!extension) return null;
	const candidate = `${file.slice(0, -extension.length)}.test${extension}`;
	return pathExists(candidate) ? candidate : null;
}

function qualityTestsForFiles(files, pathExists) {
	const tests = [];
	for (const file of files) {
		if (RUNTIME_CONTRACT_PATTERN.test(file)) {
			tests.push(PLUGIN_MANIFESTS_TEST);
			continue;
		}
		if (file.startsWith(".github/workflows/")) {
			tests.push(...(WORKFLOW_CONTRACT_TESTS.get(file) ?? [QUALITY_GATES_TEST]));
			continue;
		}
		if (file.startsWith("scripts/")) {
			tests.push(companionTest(file, pathExists) ?? QUALITY_GATES_TEST);
			continue;
		}
		if (file === "package.json" || file === "turbo.json") tests.push(QUALITY_GATES_TEST);
	}
	return [...new Set(tests)].sort();
}

export function createImpactTestPlan(
	files,
	pathExists = (file) => existsSync(join(repoRoot, file)),
	{ lockfileImpacts = [] } = {},
) {
	const normalizedFiles = [...new Set(files.map((file) => file.replaceAll("\\", "/")))].sort();
	const qualityTests = qualityTestsForFiles(normalizedFiles, pathExists);
	const runQuality = qualityTests.length > 0;
	const selectionErrors = [];

	const applyMapping = (file, mapping, kind) => {
		const testWorkspace = WORKSPACE_PACKAGES.find((candidate) => candidate.key === mapping.workspaceKey);
		const missingTests = mapping.tests.filter((test) => !pathExists(`${testWorkspace?.dir ?? ""}/${test}`));
		if (!testWorkspace?.scripts.test || missingTests.length > 0) {
			selectionErrors.push(`${file} has an invalid ${kind} test mapping`);
			return;
		}
		const target = targetForWorkspace(grouped, testWorkspace, selectionErrors);
		target?.directTests.push(...mapping.tests);
	};
	const grouped = new Map();
	for (const impact of lockfileImpacts) {
		const workspace = WORKSPACE_PACKAGES.find((candidate) => candidate.key === impact.key);
		if (!workspace) {
			selectionErrors.push(`bun.lock changed unknown workspace ${impact.key}`);
			continue;
		}
		if (impact.dependencies.length === 0) {
			selectionErrors.push(`bun.lock changed ${impact.key} without an identifiable direct dependency`);
			continue;
		}
		const stillDeclared = impact.dependencies.filter((dependency) => dependency in workspace.dependencies);
		// 平台原生包只按平台表动态选包，源码里没有任何 import 可以匹配；已经声明归属测试时再扫一遍整个
		// 工作区（桌面侧三千多个文件）没有额外信息，只会把选择耗时推高十几秒。
		const mappedByDeclaration =
			stillDeclared.length > 0 && stillDeclared.every((dependency) => EXPLICIT_DEPENDENCY_SOURCES.has(dependency));
		const importers = mappedByDeclaration ? [] : dependencyImporterFiles(workspace, impact.dependencies);
		if (importers.length === 0) {
			// 只有 vite/vitest 配置引用该依赖（例如所有插件共用 @astravia-org/plugin-vite）时同样没有源码 importer；
			// 这类构建工具依赖的变更由工具包自己的测试覆盖，不要求每个消费插件都再选一遍无关测试。
			if (dependencyConfigImporterFiles(workspace, impact.dependencies).length > 0) continue;
			// 纯声明式插件包（如颜色主题）没有源码与包级测试，只在 pack/check 脚本里调用构建 CLI；
			// 没有可选择的行为测试，由 plugin-manifests 守卫覆盖其清单契约。
			if (!workspace.scripts.test && !workspaceHasSourceCode(workspace)) continue;
			// 依赖被整体删掉时源码里当然没有任何 import——这正是删除该达成的结果，不需要再选测试。
			// 只有仍然声明在 package.json 里却找不到使用点的依赖，才说明这里漏了影响面；
			// 平台原生包按平台表动态选包、没有静态 import，由 EXPLICIT_DEPENDENCY_SOURCES 声明归属。
			if (stillDeclared.length === 0) continue;
			const uncovered = stillDeclared.filter((dependency) => !EXPLICIT_DEPENDENCY_SOURCES.has(dependency));
			if (uncovered.length > 0) {
				selectionErrors.push(
					`bun.lock changed ${impact.key} dependencies ${uncovered.join(", ")} without importing source files`,
				);
				continue;
			}
			const mappedFiles = [
				...new Set(stillDeclared.flatMap((dependency) => EXPLICIT_DEPENDENCY_SOURCES.get(dependency))),
			].sort();
			const missingFiles = mappedFiles.filter((file) => !pathExists(`${workspace.dir}/${file}`));
			if (missingFiles.length > 0) {
				selectionErrors.push(
					`bun.lock changed ${impact.key} dependencies ${stillDeclared.join(", ")} are mapped to missing files ${missingFiles.join(", ")}`,
				);
				continue;
			}
			for (const relativeFile of mappedFiles) addTargetFile(grouped, workspace, relativeFile, selectionErrors);
			continue;
		}
		for (const relativeFile of importers) addTargetFile(grouped, workspace, relativeFile, selectionErrors);
	}
	for (const file of normalizedFiles) {
		if (file.startsWith("scripts/") || ROOT_GLOBAL_TEST_FILES.has(file)) continue;
		const workspace = workspaceForFile(file);
		if (!workspace) continue;
		const relativeFile = file.slice(workspace.dir.length + 1);
		if (!pathExists(file)) {
			const retired = RETIRED_SOURCE_TESTS.get(file);
			if (!retired) {
				selectionErrors.push(`${file} was deleted; add an explicit regression test or mapping`);
				continue;
			}
			applyMapping(file, retired, "retired source");
			continue;
		}
		if (RUNTIME_CONTRACT_PATTERN.test(relativeFile)) {
			continue;
		}
		if (PACKAGE_CONFIG_PATTERN.test(relativeFile)) {
			continue;
		}
		const mapped = EXPLICIT_SOURCE_TESTS.get(file);
		if (mapped) {
			applyMapping(file, mapped, "explicit");
			continue;
		}
		if (!CODE_FILE_PATTERN.test(relativeFile)) continue;
		addTargetFile(grouped, workspace, relativeFile, selectionErrors);
	}

	return {
		files: normalizedFiles,
		lockfileImpacts,
		qualityTests,
		runQuality,
		selectionErrors: [...new Set(selectionErrors)].sort(),
		targets: [...grouped.values()]
			.map((target) => ({
				...target,
				directTests: [...new Set(target.directTests)].sort(),
				relatedSources: [...new Set(target.relatedSources)].sort(),
			}))
			.sort((left, right) => left.key.localeCompare(right.key)),
	};
}

function runCapturedBun(args, cwd) {
	const result = spawnSync("bun", args, {
		cwd,
		encoding: "utf8",
		env: process.env,
		maxBuffer: 64 * 1024 * 1024,
		shell: false,
	});
	if (result.stdout) process.stdout.write(result.stdout);
	if (result.stderr) process.stderr.write(result.stderr);
	if (result.error) console.error(result.error.message);
	return {
		code: result.status ?? 1,
		output: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
	};
}

/**
 * `vitest related` runs after the direct tests are excluded, so a source whose only
 * importer is its own companion test leaves an empty selection. That is coverage, not
 * a missing test: the regression test already ran in the direct batch.
 */
export function emptyRelatedSelectionIsCovered(directTests) {
	return directTests.length > 0;
}

function runTargetedTests(target) {
	const cwd = join(repoRoot, target.dir);
	const runner = join(repoRoot, "scripts/quality/run-vitest.mjs");
	for (const prerequisite of target.prerequisites) {
		ok(`[test:impact] ${target.key}: prerequisite bun ${prerequisite.join(" ")}`);
		const prerequisiteCode = runBun(prerequisite, { cwd });
		if (prerequisiteCode !== 0) return prerequisiteCode;
	}
	if (target.directTests.length > 0) {
		ok(`[test:impact] ${target.key}: direct tests ${target.directTests.join(", ")}`);
		const directCode = runBun([runner, "--run", ...target.vitestArgs, ...target.directTests], { cwd });
		if (directCode !== 0) return directCode;
	}
	if (target.relatedSources.length === 0) return 0;

	ok(`[test:impact] ${target.key}: tests related to ${target.relatedSources.join(", ")}`);
	const related = runCapturedBun(
		[
			runner,
			"related",
			...target.relatedSources,
			"--run",
			"--passWithNoTests=false",
			...target.vitestArgs,
			...target.directTests.map((test) => `--exclude=${test}`),
		],
		cwd,
	);
	if (related.code === 0) return 0;
	if (!/No test files found|No test suite found/i.test(related.output)) return related.code;
	if (emptyRelatedSelectionIsCovered(target.directTests)) {
		ok(`[test:impact] ${target.key}: related sources covered by direct tests`);
		return 0;
	}

	console.error(`[test:impact] ${target.key}: no related tests found; add a regression test or explicit test mapping`);
	return 1;
}

function printPlan(plan, selection) {
	console.log(
		selection.files.length > 0
			? `[test:impact] scope=explicit files=${selection.files.length}`
			: `[test:impact] scope=git base=${selection.base}`,
	);
	console.log(`[test:impact] changed files: ${plan.files.length}`);
	if (plan.runQuality) console.log(`[test:impact] quality tests: ${plan.qualityTests.join(", ")}`);
	for (const target of plan.targets) {
		const mode = `direct=${target.directTests.length}, related=${target.relatedSources.length}`;
		console.log(`[test:impact] ${target.key}: ${mode}`);
	}
	if (plan.selectionErrors.length > 0) {
		console.log(`[test:impact] selection errors: ${plan.selectionErrors.join("; ")}`);
	}
}

export function runImpactTestPlan(plan) {
	if (plan.selectionErrors.length > 0) return 1;
	const buildDependencies = buildableTestDependencies(plan.targets.map((target) => target.key));
	if (buildDependencies.length > 0) {
		ok(`[test:impact] building workspace dependencies: ${buildDependencies.join(", ")}`);
		const buildCode = runBun([
			"x",
			"turbo",
			"run",
			"build",
			"--summarize",
			...buildDependencies.map((packageName) => `--filter=${packageName}`),
		]);
		if (buildCode !== 0) return buildCode;
	}
	if (plan.runQuality) {
		const qualityCode = runBun([join(repoRoot, "scripts/quality/run-vitest.mjs"), "--run", ...plan.qualityTests]);
		if (qualityCode !== 0) return qualityCode;
	}
	if (plan.targets.length === 0) {
		ok("[test:impact] no affected testable code; skip");
		return 0;
	}

	for (const target of plan.targets) {
		const code = runTargetedTests(target);
		if (code !== 0) return code;
	}
	return 0;
}

export function main(args = process.argv.slice(2)) {
	try {
		const selection = parseImpactArgs(args);
		const files = selection.files.length > 0 ? selection.files : changedFiles(selection.base);
		if (files.some((file) => file.replaceAll("\\", "/") === "bun.lock")) {
			return runBun(["run", "test:changed", "--base", selection.base, "--", ...files]);
		}
		const plan = createImpactTestPlan(files);
		printPlan(plan, selection);
		if (files.length === 0 || selection.dryRun) return 0;
		return runImpactTestPlan(plan);
	} catch (error) {
		console.error(`[test:impact] ${error instanceof Error ? error.message : String(error)}`);
		return 1;
	}
}

if (isDirectRun(import.meta.url)) process.exit(main());
