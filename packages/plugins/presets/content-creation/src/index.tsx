import { definePlugin } from "@astravia-org/plugin-sdk";
import { lazy, Suspense } from "react";
import "@xyflow/react/dist/style.css";
import "./styles/index.css";
import { ContentRunApprovalDialog } from "./plugin/ContentRunApprovalDialog";
import { registerContentCreationTools } from "./plugin/tools";
import { ContentCreationPluginRuntime } from "./plugin/runtime";
import { SETTINGS_VIEW_ID } from "./settings/view-id";

/** 画布工作台与设置页按打开时机懒加载，避免冷启动即求值 `@xyflow/react` 整套画布模块。 */
const LazyContentCreationPanel = lazy(async () => ({
	default: (await import("./panel/ContentCreationPanel")).ContentCreationPanel,
}));
const LazyContentSettingsView = lazy(async () => ({
	default: (await import("./settings/SettingsView")).ContentSettingsView,
}));

export default definePlugin({
	async activate(ctx) {
		const runtime = await ContentCreationPluginRuntime.create(ctx);
		const cleanup = () => {
			try {
				runtime.publishPromptAttachment(null);
			} finally {
				runtime.dispose();
			}

		};
		try {
			// Each contribution closes over this activation's runtime instead of reading module state.
			const WorkspacePanel = () => (
				<Suspense fallback={null}>
					<LazyContentCreationPanel runtime={runtime} />
				</Suspense>
			);
			const RunApprovalDialog = () => <ContentRunApprovalDialog runtime={runtime} />;
			// icon 省略：宿主用 plugin.json#icon → ctx.plugin.iconUrl 填品牌图。
			ctx.ui.registerActivityTab({
				id: "workspace",
				label: "%tab.workspace.label%",
				component: WorkspacePanel,
				scope_use: ["conversation", "project"],
				// 工作台画布很吃宽度：这张卡默认拉满；用户拖过就以用户为准，也不影响别的标签卡。
				defaultWidth: "max",
				// 默认上栏；工具注入由 agent.tools 与路由独立贡献，不再经输入栏开关门控。
				initiallyVisible: true,
			});
			ctx.ui.registerWorkspaceView({
				id: SETTINGS_VIEW_ID,
				label: "%settings.page.title%",
				description: "%settings.page.tagline%",
				// 不声明 icon：宿主回落到 plugin.json 里的品牌图标。
				iconTint: false,
				// 日常入口是内容创作活动 Tab；这页只放密钥与模型配置。
				sidebar: false,
				component: function ContentCreationSettingsView() {
					return (
						<Suspense fallback={null}>
							<LazyContentSettingsView store={runtime.settings} />
						</Suspense>
					);
				},
			});
			ctx.ui.registerGlobalSlot({ id: "run-approval", component: RunApprovalDialog });
			registerContentCreationTools(
				ctx,
				runtime.agent,
				runtime.runApprovals,
				runtime.localAssets,
				() => runtime.readSelectedNodeIds(),
			);
			return cleanup;
		} catch (error) {
			cleanup();
			throw error;
		}
	},
});
