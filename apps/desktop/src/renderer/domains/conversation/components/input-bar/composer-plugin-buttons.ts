import type { ConversationScenario } from "@astravia-org/plugin-sdk";
import type { RegisteredComposerButton } from "@shared/store/plugin-atoms";

/**
 * 输入栏左侧按钮的可见性裁决。
 *
 * 与活动面板标签卡的 isolate 判定同一口径：`hardIsolation` 的插件没被激活时，它的按钮不该出现——
 * 否则用户点开一个被隔离插件的入口，只会得到「功能未启用」。
 *
 * 场景仍是 fail-closed：声明了 `scope_use` 才在这些场景出现，缺省/空数组 = 不显示。
 *
 * 但「场景未知」不等于「不适用」：新会话页还没有会话快照，`currentScenarioAtom` 是 null，
 * 而输入栏本身就在那儿。以前这种情况一律隐藏，表现是「打开对话后魔杖按钮不见了」。
 * 未知场景按单专家会话处理——那正是这个输入栏所在的位置。
 */
const UNKNOWN_SCENARIO_FALLBACK: ConversationScenario = "conversation";

export function resolveComposerButtons(
	buttons: readonly RegisteredComposerButton[],
	options: {
		readonly scenario: ConversationScenario | undefined;
		readonly isolatedOffPluginIds: ReadonlySet<string>;
	},
): RegisteredComposerButton[] {
	const { isolatedOffPluginIds } = options;
	const scenario = options.scenario ?? UNKNOWN_SCENARIO_FALLBACK;
	return buttons.filter((button) => {
		if (isolatedOffPluginIds.has(button.pluginId)) return false;
		const scope = button.scope_use;
		if (!scope || scope.length === 0) return false;
		return scope.includes(scenario);
	});
}
