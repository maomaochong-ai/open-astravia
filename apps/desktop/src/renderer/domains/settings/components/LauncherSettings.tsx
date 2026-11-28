import { useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { LauncherSettingsView, type LauncherPreviewGroupView } from "@astravia-org/theme-ui/settings";
import { eventToShortcut, formatShortcut } from "@shared/lib/platform";
import { commandMenuOpenAtom } from "@shared/store/atoms";
import { useShortcutsSettingsModel } from "./useShortcutsSettingsModel";

/** 唤出命令面板的那条动作 id；改键与读取都按它找。 */
const LAUNCHER_SHORTCUT_ID = "open-command-menu";

/**
 * 设置 → 启动器。
 *
 * 视图直接复用主题包里的 `LauncherSettingsView`：Hero 里的缩影、特性单卡片、改键区都是同一份
 * 实现，主题改版时这一页自动跟上。这里只负责喂数据——当前快捷键、改键回调、缩影的示意数据。
 */
export function LauncherSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const setCommandMenuOpen = useSetAtom(commandMenuOpenAtom);
	const shortcuts = useShortcutsSettingsModel();
	const action = shortcuts.shortcutActions.find((item) => item.id === LAUNCHER_SHORTCUT_ID);

	// 缩影：三组示意数据，与真实面板的分组同名同色，用户打开后能对上号。
	// 缩影：与上游同一组示意数据（两条进行中 + 一条最近项目），状态与真实面板同名同色。
	const previewGroups: LauncherPreviewGroupView[] = [
		{
			label: t("launcher.preview.inProgress"),
			rows: [
				{
					icon: "icon-[solar--chat-round-linear]",
					title: t("launcher.preview.waitingSession"),
					meta: t("launcher.preview.waitingMeta"),
					status: "waiting",
				},
				{
					icon: "icon-[solar--bolt-linear]",
					title: t("launcher.preview.runningSession"),
					meta: t("launcher.preview.runningMeta"),
					status: "running",
				},
			],
		},
		{
			label: t("launcher.preview.recent"),
			rows: [
				{
					icon: "icon-[solar--folder-with-files-linear]",
					title: t("launcher.preview.recentProject"),
					meta: t("launcher.preview.recentMeta"),
				},
			],
		},
	];

	const features = [
		{ icon: "icon-[solar--bolt-linear]", title: t("launcher.features.active.title"), description: t("launcher.features.active.description") },
		{ icon: "icon-[solar--magnifer-linear]", title: t("launcher.features.search.title"), description: t("launcher.features.search.description") },
		{ icon: "icon-[solar--add-circle-linear]", title: t("launcher.features.newSession.title"), description: t("launcher.features.newSession.description") },
		{ icon: "icon-[solar--widget-4-linear]", title: t("launcher.features.plugins.title"), description: t("launcher.features.plugins.description") },
	];

	return (
		<LauncherSettingsView
			labels={{
				title: t("launcher.title"),
				subtitle: t("launcher.subtitle"),
				pressBefore: t("launcher.pressBefore"),
				pressAfter: t("launcher.pressAfter"),
				tryNow: t("launcher.tryNow"),
				previewPlaceholder: t("launcher.preview.placeholder"),
				previewNewSession: t("launcher.preview.newSession"),
				previewOpen: t("launcher.preview.open"),
				previewClose: t("launcher.preview.close"),
				status: {
					waiting: t("launcher.preview.status.waiting"),
					running: t("launcher.preview.status.running"),
					unread: t("launcher.preview.status.unread"),
				},
				featuresTitle: t("launcher.featuresTitle"),
				shortcutSectionTitle: t("launcher.shortcutSectionTitle"),
				shortcutTitle: t("launcher.shortcutTitle"),
				shortcutDescription: t("launcher.shortcutDescription"),
				shortcutPlaceholder: shortcuts.shortcutPlaceholder,
				resetLabel: shortcuts.resetLabel,
				sidebarHint: t("launcher.sidebarHint"),
			}}
			previewGroups={previewGroups}
			features={features}
			featuresSection={{ id: "launcher-features" }}
			shortcutSection={{ id: "launcher-shortcut" }}
			shortcut={action?.effectiveShortcut ?? ""}
			shortcutIsDefault={action?.isDefault ?? true}
			onShortcutChange={(value) => shortcuts.onShortcutChange(LAUNCHER_SHORTCUT_ID, value)}
			onShortcutReset={() => shortcuts.onShortcutReset(LAUNCHER_SHORTCUT_ID)}
			eventToShortcut={eventToShortcut}
			formatShortcut={formatShortcut}
			onOpenLauncher={() => setCommandMenuOpen(true)}
		/>
	);
}
