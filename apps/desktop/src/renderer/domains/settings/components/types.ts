import type { SettingsTab } from "@shared/store/atoms";

export interface SettingsNavigationChild {
	key: string;
	label: string;
	icon: string;
	iconUrl?: string;
	title?: string;
}

export interface SettingsNavigationItem {
	beta?: boolean;
	icon: string;
	/** 图标底衬的 token 类；不给则平铺图标。 */
	iconBackgroundClass?: string;
	key: SettingsTab;
	label: string;
	title?: string;
	/** 可展开的下级入口；有值时侧栏项右侧出现展开按钮。 */
	children?: readonly SettingsNavigationChild[];
}

export interface SettingsNavigationGroup {
	key: string;
	/** 分组标题；缺省表示不显示标题的尾段（如「更多选项」）。 */
	label?: string;
	items: readonly SettingsNavigationItem[];
}

export interface SettingsPageModel {
	activeTab: SettingsTab;
	betaBadgeLabel: string;
	narrow: boolean;
	onSelectTab: (tab: SettingsTab) => void;
	groups: readonly SettingsNavigationGroup[];
	/** 内容区改渲染这个插件工作区视图（设置壳内嵌），而不是标签自己的设置页。 */
	embeddedView?: { pluginId: string; viewId: string };
	/** 内嵌视图的深链参数。 */
	embeddedViewParams: Readonly<Record<string, string>>;
	/** 展开的下级入口不是设置标签，由宿主自行导航（当前是插件工作区页面）。 */
	onSelectNavigationChild: (key: string) => void;
	/** 关闭内嵌视图，回到「更多选项」列表。 */
	onCloseEmbeddedView: () => void;
	/** 当前内嵌视图对应的下级入口 key，用于侧栏高亮与自动展开。 */
	activeNavigationChildKey?: string;
}
