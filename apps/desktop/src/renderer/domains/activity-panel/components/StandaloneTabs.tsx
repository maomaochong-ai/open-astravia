import type { ActivityTabKey } from "@shared/lib/project-profile";
import {
	isConversationBusyAtom,
	openOrRestoreActivityTabAtom,
} from "@shared/store/atoms";
import { pendingInteractionPathsAtom } from "@shared/store/pending-interactions-atoms";
import {
	closeStandaloneActivityTabAtom,
	reorderStandaloneActivityTabsAtom,
	selectStandaloneActivityTabAtom,
	standaloneActivityHostAtom,
	standaloneActivityViewAtom,
	standaloneAddableTabsAtom,
} from "@shared/store/standalone-activity-atoms";
import { StandaloneTabsView } from "@astravia-org/theme-ui/activity";
import { useAtomValue, useSetAtom } from "jotai";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityTabContextMenu } from "./activity-panel/ActivityTabContextMenu";

/** 独立模式的顶栏标签；分栏时不渲染，标题照常显示。 */
export function StandaloneTabs({
	sessionTitle,
	sessionCrumb,
	sessionLabel,
}: {
	readonly sessionTitle: string;
	/** 会话标签里「对话」前面的「项目 / 分支 /」。 */
	readonly sessionCrumb?: ReactNode;
	/** 第一个标签的名字，默认「对话」；新会话页写「新会话」。 */
	readonly sessionLabel?: string;
}): JSX.Element | null {
	const { t } = useTranslation("project");
	const view = useAtomValue(standaloneActivityViewAtom);
	const host = useAtomValue(standaloneActivityHostAtom);
	const addable = useAtomValue(standaloneAddableTabsAtom);
	const select = useSetAtom(selectStandaloneActivityTabAtom);
	const close = useSetAtom(closeStandaloneActivityTabAtom);
	const reorder = useSetAtom(reorderStandaloneActivityTabsAtom);
	const openTab = useSetAtom(openOrRestoreActivityTabAtom);
	const [tabMenu, setTabMenu] = useState<{ key: ActivityTabKey; x: number; y: number } | null>(null);
	const busy = useAtomValue(isConversationBusyAtom);
	const waitingPaths = useAtomValue(pendingInteractionPathsAtom);
	const labels = useMemo(
		() => ({
			tabList: t("standalone.tabList"),
			session: sessionLabel ?? t("standalone.session"),
			add: t("standalone.add"),
			close: t("standalone.close"),
			running: t("standalone.sessionRunning"),
			waiting: t("standalone.sessionWaiting"),
		}),
		[sessionLabel, t],
	);
	if (!view.enabled || !host) return null;

	const add = (key: string): void => {
		openTab({ workspaceId: host.workspaceId, key: key as ActivityTabKey });
	};

	const closeTabs = (keys: readonly ActivityTabKey[]): void => {
		for (const key of keys) close(key);
	};

	return (
		<>
			<StandaloneTabsView
				sessionTitle={sessionTitle}
				sessionCrumb={sessionCrumb}
				sessionStatus={waitingPaths.has(host.scope) ? "waiting" : busy ? "running" : "idle"}
				tabs={view.tabs}
				active={view.active}
				addable={addable}
				onSelect={(key) => select(key as ActivityTabKey | null)}
				onClose={(key) => close(key as ActivityTabKey)}
				onAdd={add}
				onReorder={(keys) => reorder(keys as ActivityTabKey[])}
				onTabContextMenu={(key, point) => setTabMenu({ key: key as ActivityTabKey, ...point })}
				labels={labels}
			/>
			{tabMenu ? (
				<ActivityTabContextMenu
					items={view.tabs.map((tab) => ({ key: tab.key, removable: true }))}
					labels={{
						closeTab: t("tabPicker.closeTab"),
						closeLeft: t("tabPicker.closeLeft"),
						closeRight: t("tabPicker.closeRight"),
						closeOthers: t("tabPicker.closeOthers"),
						closeAll: t("tabPicker.closeAll"),
					}}
					x={tabMenu.x}
					y={tabMenu.y}
					tabKey={tabMenu.key}
					onClose={() => setTabMenu(null)}
					onCloseTabs={closeTabs}
				/>
			) : null}
		</>
	);
}
