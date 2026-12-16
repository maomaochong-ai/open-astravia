import {
	activeInputActionIdsAtom,
	activeSessionAtom,
	inputValueAtom,
	currentScenarioAtom,
	pluginComposerButtonsAtom,
	pluginInputActionsAtom,
} from "@shared/store/atoms";
import { ComposerPluginButtonView } from "@astravia-org/theme-ui/chat/ComposerPluginButton";
import { getDefaultStore, useAtomValue } from "jotai";
import { useMemo } from "react";
import { usePluginTextResolver } from "@domains/plugins/runtime/plugin-i18n";
import { resolveComposerButtons } from "./composer-plugin-buttons";

/**
 * 输入栏模型选择器左侧的插件按钮。
 *
 * 会话坐标在**点击那一刻**从默认 store 读：按钮不订阅会话对象，否则流式期间每条消息都会
 * 让这一排重渲染；而点击时需要的是当下的会话，不是渲染时那一份。
 * 插件文案走插件自己的 i18n（与其它贡献点一致），宿主只负责排布与层级。
 */
export function ComposerPluginActions(): JSX.Element | null {
	const buttons = useAtomValue(pluginComposerButtonsAtom);
	const scenario = useAtomValue(currentScenarioAtom) ?? undefined;
	const inputActions = useAtomValue(pluginInputActionsAtom);
	const activeInputActionIds = useAtomValue(activeInputActionIdsAtom);
	const resolvePluginText = usePluginTextResolver();

	const isolatedOffPluginIds = useMemo(() => {
		const off = new Set<string>();
		for (const action of inputActions) {
			if (action.hardIsolation && !activeInputActionIds.has(action.actionId)) off.add(action.pluginId);
		}
		return off;
	}, [inputActions, activeInputActionIds]);

	const visible = useMemo(
		() => resolveComposerButtons(buttons, { scenario, isolatedOffPluginIds }),
		[buttons, scenario, isolatedOffPluginIds],
	);

	if (visible.length === 0) return null;

	return (
		<span className="flex shrink-0 items-center gap-0.5" data-composer-plugin-actions="true">
			{visible.map((button) => (
				<ComposerPluginButtonView
					key={button.buttonId}
					id={button.buttonId}
					label={resolvePluginText(button.pluginId, button.label)}
					icon={button.icon}
					disabled={button.disabled}
					canShowCard={button.canShowCard}
					busy={button.busy}
					subscribeState={button.subscribeState}
					card={
						button.description
							? {
									description: resolvePluginText(button.pluginId, button.description),
									...(button.onOpenSettings
										? {
												// 文字入口比齿轮图标显眼：用户想知道这个按钮背后能配什么。
												link: {
													key: "settings",
													label: resolvePluginText(
														button.pluginId,
														button.settingsLabel ?? button.label,
													),
													onSelect: button.onOpenSettings,
												},
											}
										: {}),
								}
							: null
					}
					onClick={() => {
						const store = getDefaultStore();
						const session = store.get(activeSessionAtom);
						button.onClick({
							sessionPath: session?.sessionPath ?? null,
							cwd: session?.cwd ?? null,
							// 注册层再按 conversation.draft.read 决定给不给。
							draft: store.get(inputValueAtom),
						});
					}}
				/>
			))}
		</span>
	);
}
