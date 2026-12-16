import {
	formatTriggerIndicatorCount,
	resolveCommandMenuTriggerIndicator,
} from "@domains/command-menu/lib/trigger-indicator";
import { formatShortcut } from "@shared/lib/platform";
import { getEffectiveShortcut, loadShortcutBindings } from "@shared/lib/shortcuts";
import { commandMenuOpenAtom } from "@shared/store/atoms";
import { attentionSessionPathsAtom } from "@shared/store/attention-sessions-atoms";
import { pendingInteractionPathsAtom } from "@shared/store/pending-interactions-atoms";
import { runningSessionPathsAtom } from "@shared/store/running-sessions-atoms";
import { ButtonGroupItem } from "@astravia-org/ui/button-group";
import { cn } from "@astravia-org/ui/utils";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useMemo, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";

/**
 * 侧栏顶部的 Command Menu 入口。
 *
 * 主入口是 ⌘T，这个按钮只是可发现性的兜底，因此保持图标按钮形态，作为侧栏顶栏
 * 玻璃按钮组的一格：顶栏在 mac 上要给红绿灯让出 78px，侧栏最窄 180px 时留给
 * actions 的净宽不足 70px，放不下「输入框样式」的触发条。快捷键提示挂在 title 上，
 * 并跟随用户改键。
 *
 * 面板里「进行中」组有会话时，图标右上角挂一个数字角标（会话数）：等回答为琥珀色、
 * 跑完未看为主色、只是在跑为低调的中性色——数字已经说明「有事」，颜色只区分要不要动手。
 */
/** Tailwind 只认字面量类名，所以按状态写成常量表。 */
const TRIGGER_INDICATOR_TONE = {
	waiting: "bg-amber-500 text-white",
	unread: "bg-primary text-primary-foreground",
	running: "bg-foreground/15 text-foreground",
} as const;

export function SidebarCommandMenuTrigger(): JSX.Element {
	const { t } = useTranslation("common");
	const setOpen = useSetAtom(commandMenuOpenAtom);
	const [shortcut, setShortcut] = useState("");
	const runningPaths = useAtomValue(runningSessionPathsAtom);
	const waitingPaths = useAtomValue(pendingInteractionPathsAtom);
	const attentionPaths = useAtomValue(attentionSessionPathsAtom);
	const indicator = useMemo(
		() => resolveCommandMenuTriggerIndicator({ runningPaths, waitingPaths, attentionPaths }),
		[runningPaths, waitingPaths, attentionPaths],
	);

	useEffect(() => {
		let active = true;
		const apply = (bindings: Parameters<typeof getEffectiveShortcut>[1]) => {
			if (active) setShortcut(getEffectiveShortcut("open-command-menu", bindings));
		};
		void loadShortcutBindings().then(apply);
		return window.astravia.config.onShortcutsChanged((event) => apply(event.bindings ?? {}));
	}, []);

	const label = t("commandMenu.trigger");
	const base = shortcut ? `${label} (${formatShortcut(shortcut)})` : label;
	const hint = indicator ? `${base} · ${t(`commandMenu.sessionStatus.${indicator.status}`)}` : base;

	return (
		<ButtonGroupItem
			className="no-drag"
			aria-label={hint}
			title={hint}
			icon={
				<span aria-hidden="true" className="relative flex size-3.5 items-center justify-center">
					<span className="icon-[solar--command-linear] size-3.5" />
					{indicator ? (
						<span
							data-trigger-indicator={indicator.status}
							className={cn(
								"absolute -right-2 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-[3px] text-[9px] font-semibold leading-none tabular-nums",
								TRIGGER_INDICATOR_TONE[indicator.status],
							)}
						>
							{formatTriggerIndicatorCount(indicator.count)}
						</span>
					) : null}
				</span>
			}
			onClick={() => setOpen(true)}
		/>
	);
}
